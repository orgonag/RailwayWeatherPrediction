"""Bundle named ECCC community forecasts independently of the point-model provider."""
import json
import math
import os
from datetime import datetime, timezone
from urllib.parse import urljoin, urlsplit

from refresh_warnings import BOUNDS, DATA, fetch_page, valid_time

ITEMS = "https://api.weather.gc.ca/collections/citypageweather-realtime/items"


def area_forecast(feature):
    p = feature["properties"]
    group = p.get("forecastGroup") or {}
    issued = (group.get("timestamp") or {}).get("en")
    coordinates = feature["geometry"]["coordinates"]
    if not issued or not group.get("forecasts") or not valid_time(issued):
        return None
    if feature["geometry"]["type"] != "Point" or len(coordinates) != 2 or not all(map(math.isfinite, coordinates)):
        raise ValueError("Invalid ECCC forecast location")
    periods = []
    for forecast in group["forecasts"][:7]:
        name = forecast.get("period", {}).get("value", {}).get("en")
        summary = forecast.get("textSummary", {}).get("en")
        if name and summary:
            periods.append({"name": name, "summary": summary})
    if not periods:
        return None
    url = p["url"]["en"]
    if urlsplit(url).scheme != "https" or urlsplit(url).hostname != "weather.gc.ca":
        raise ValueError("Invalid ECCC city page link")
    return {"id": feature["id"], "name": p["name"]["en"], "lat": coordinates[1], "lon": coordinates[0],
            "issuedAt": issued, "sourceUrl": url, "periods": periods}


def snapshot(read=fetch_page):
    source = ITEMS + "?bbox=" + ",".join(map(str, BOUNDS)) + "&limit=100&f=json"
    url = source
    seen = set()
    forecasts = {}
    ids = set()
    errors = []
    while url:
        if urlsplit(url)._replace(query="", fragment="").geturl() != ITEMS or url in seen or len(seen) >= 15:
            raise ValueError("Invalid ECCC forecast pagination")
        seen.add(url)
        page = read(url)
        if page.get("type") != "FeatureCollection" or not isinstance(page.get("features"), list):
            raise ValueError("Invalid ECCC forecast response")
        for feature in page["features"]:
            key = feature["id"]
            ids.add(key)
            forecast = area_forecast(feature)
            if forecast:
                forecasts[key] = forecast
            else:
                errors.append(f"{key}: forecast unavailable")
        link = next((l["href"] for l in page["links"] if l.get("rel") == "next"), None)
        if not link and isinstance(page.get("numberMatched"), int) and len(ids) < page["numberMatched"]:
            raise ValueError("Truncated ECCC community forecasts")
        url = urljoin(url, link) if link else None
    if not forecasts:
        raise ValueError("No issued ECCC community forecasts available")
    return {"fetchedAt": datetime.now(timezone.utc).isoformat(), "sourceUrl": source, "forecasts": list(forecasts.values()), "errors": errors}


if __name__ == "__main__":
    result = snapshot()
    output = DATA / "official-forecasts.json"
    temp = output.with_suffix(".tmp")
    temp.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
    os.replace(temp, output)
    print(f"ECCC community forecasts: {len(result['forecasts'])}, missing: {len(result['errors'])}")
