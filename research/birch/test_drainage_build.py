import unittest

import numpy as np
from rasterio.transform import from_origin

from build_section_drainage import polygons, upstream_mask


class DrainageBuildTests(unittest.TestCase):
    def test_accepts_inflows_and_ignores_adjacent_outflows(self):
        # North and southwest neighbours drain to the centre. The east one drains away.
        grid = np.zeros((5, 5), dtype="uint8")
        grid[1, 2] = 4
        grid[3, 1] = 128
        grid[2, 3] = 1
        mask = upstream_mask(grid, (2, 2))
        self.assertEqual(set(map(tuple, np.argwhere(mask))), {(1, 2), (2, 2), (3, 1)})
        area = polygons(mask, from_origin(0, 5, 1, 1))
        self.assertTrue(area.is_valid)
        self.assertEqual(area.area, 3)

    def test_rejects_trace_reaching_work_window_edge(self):
        grid = np.zeros((4, 4), dtype="uint8")
        grid[0, 1] = 4
        with self.assertRaisesRegex(ValueError, "boundary"):
            upstream_mask(grid, (1, 1))

    def test_keeps_hole_in_contributing_cells(self):
        mask = np.ones((3, 3), dtype="uint8")
        mask[1, 1] = 0
        area = polygons(mask, from_origin(0, 3, 1, 1))
        self.assertTrue(area.is_valid)
        self.assertEqual(len(area.interiors), 1)
        self.assertEqual(area.area, 8)
