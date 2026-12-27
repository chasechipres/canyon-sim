"""Where the map is and how it's cut up (used by prep_data.py and check_map.py). All places are in metres east and north
of the region's corner, the same numbers the app uses; they can be negative."""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Square:
    """One piece of the map, built by itself. x counts from the west edge and y from the north edge."""

    x: int
    y: int
    west: float
    north: float
    side: float

    @property
    def name(self) -> str:
        return f"{self.x}-{self.y}"

    @property
    def south(self) -> float:
        return self.north - self.side

    @property
    def east(self) -> float:
        return self.west + self.side

    def holds(self, x: float, y: float) -> bool:
        return self.west <= x < self.east and self.south < y <= self.north


class Region:
    def __init__(self, path: Path):
        r = json.loads(path.read_text())
        self.raw, self.name, self.epsg = r, r["name"], r["epsg"]
        self.corner = tuple(r["corner_utm"])
        self.west, self.south, self.east, self.north = r["whole_m"]
        #: The part with the finest ground and photo.
        self.fine = r["fine_m"]
        self.side, self.size, self.cell = r["square_m"], r["size_m"], r["cell_m"]
        self.cols, self.rows = (self.east - self.west) / self.side, (self.north - self.south) / self.side
        if self.cols % 1 or self.rows % 1 or self.side % self.cell:
            raise SystemExit("region.json: edges must be whole squares")
        self.cols, self.rows = int(self.cols), int(self.rows)

    @property
    def utm(self) -> tuple[float, float, float, float]:
        x, y = self.corner
        return (x + self.west, y + self.south, x + self.east, y + self.north)

    def squares(self) -> list[Square]:
        return [Square(x, y, self.west + x * self.side, self.north - y * self.side, self.side) for y in range(self.rows) for x in range(self.cols)]

    def square_utm(self, q: Square, margin: float = 0) -> tuple[float, float, float, float]:
        x, y = self.corner
        return (x + q.west - margin, y + q.south - margin, x + q.east + margin, y + q.north + margin)
