import unittest

import numpy as np

from build_armley_drainage import reaches, steps_to_gauge


class ArmleyDrainageTests(unittest.TestCase):
    def test_downstream_path_counts_cells_to_gauge(self):
        grid = np.zeros((5, 5), dtype='uint8')
        grid[1, 1], grid[1, 2] = 1, 2
        self.assertEqual(steps_to_gauge(grid, (1, 1), (2, 3)), 2)

    def test_disconnected_cycles_sinks_and_exits_fail(self):
        grid = np.array([[1, 16], [4, 0]], dtype='uint8')
        for start in ((0, 0), (1, 0), (1, 1)):
            with self.subTest(start=start), self.assertRaisesRegex(ValueError, 'does not connect'):
                steps_to_gauge(grid, start, (0, 1) if start != (0, 0) else (1, 0))

    def test_stream_junctions_support_branch_and_terminate_on_cycle(self):
        rows = {'upper': {'TO_JUNCT': 1}, 'branch': {'TO_JUNCT': 2}, 'main': {'TO_JUNCT': 3}}
        links = {1: ['branch', 'main'], 2: ['upper'], 3: []}
        self.assertTrue(reaches('upper', 'main', rows, links))
        self.assertFalse(reaches('main', 'upper', rows, links))
        self.assertFalse(reaches('upper', 'separate', rows, links))
