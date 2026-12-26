"""The canyon's animals. Run it for all of them, or name some: `python animals.py moose elk`."""
import sys

import bpy

from flyers import ALL as BIRDS
from hoofed import Deer, Elk, Moose
from pawed import Bear, Coyote, Fox, Lion

ALL = [Deer, Elk, Moose, Coyote, Fox, Bear, Lion, *BIRDS]

if __name__ == "__main__":
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for a in ALL:
        if len(sys.argv) < 2 or a.name in sys.argv[1:]:
            a().make()
