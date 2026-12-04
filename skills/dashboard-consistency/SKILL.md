---
name: rwp-dashboard-consistency
description: Review RWP weather dashboards, labels, time controls and observation/forecast consistency.
---
# Dashboard consistency

- Read AGENTS.md and docs/UI-AUDIT.md; retain the user's observed-station-only map default.
- Keep names, values, units and valid time visible. Put source/QC/method detail in a collapsed Sources & details section. Coordinates belong in exports, not dashboard callouts.
- Distinguish measured station readings, current model outlooks and daily historical statistics. Do not use one to fill gaps in another.
- Forecast thermometers and selected details follow the completed displayed raster time while a request buffers. Temperature-only playback must not wait for a raster. Radar keeps original observations.
- Check the 3/7-day controls, seven complete CST days, +168h temperature horizon, absent hours and stale snapshots. Report input is CST with a real -06:00 conversion; date-only archives retain their calendar date.
- Exercise desktop and mobile station selection, layer controls, playback, gauge history, Along the line, water scenario, reports, AI and sources. Essential callouts must remain legible without opening technical detail.
- Run full JavaScript/Python suites and data validation before committing. Build server then frontend and verify the deployed site. Sites and scheduled GitHub Pages are separate builds.
- Check a rail tap with a named station, the sampled track forecast, and a nearby gauge. Read warning status with an active, expired and unavailable source. In the Birch panel distinguish no matching reports from an unsuccessful source check. Check the dated release in Sources & feed status.

- Tap a railway chain and check the named weather and water sources, their distances, original timestamps and the three 24-hour forecast windows. Test a missing gauge, an expired or cancelled official alert, a location outside the alert polygon and a stale warning feed. Birch pilot reports belong with their original source and the mapped gross basin. Open Sources & feed status on the phone.

- On the Birch section page, test the upstream and crossing views, the minutes on either side of a known source publication, reshare counts, and the switch between replay and latest reports. The fixed archive must stay usable when optional social access is unavailable.

- On the Armley page, select all four bridges on phone and desktop. Check the unresolved outlet and both Wednesday and Thursday presets. On May 3 the highway location should appear at 1:27 p.m. CST. Verify that its uncertainty can reach two drainage areas while the earlier municipal post stays local. The discharge chart must end at the selected time and display the water-level coverage supplied by the archive.

- Open the section inspection watches from search and both study pages. On desktop and phone, verify the first qualifying public advisory, first social post and first local disruption against the source ledger. Check both sections at all three gauge thresholds. Switch to specific crossings and confirm the gauge direction and gain for each row. B4 stays in the Armley patrol area with its outlet and individual watch unresolved.

- Start at the bare site URL on phone and desktop. Verify the province fits from the US border to the 60th parallel, even with an old saved subdivision. Open a group and a named subdivision, and verify thermometer and gauge popups and More details. With a fresh rail forecast, check that all readings can be reached and More details stays visible in portrait and landscape. Check the forecast marker, official warning geography, keyboard activation, readable units and original timestamps.
- Change subdivisions and use Province view. Check that Temperature outlook preserves both map extents. Search “Elfros” and open the gauge, then search “Birch Creek replay” and open the dated study. Open Layers to exercise weather modes and Alerts to read official corridor warnings. From More, exercise Weather summary and its map links, then return to the province. Open Washout studies independently and switch case and social source. A map visit should never request the historical comparison archive.
