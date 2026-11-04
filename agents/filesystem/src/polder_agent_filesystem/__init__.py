"""Polder agent that indexes file shares for retrieval.

Windows WMI guard: on Python 3.12+ ``platform.system()``, ``machine()``, and ``uname()`` are
answered through WMI, which hangs indefinitely when the Winmgmt service is wedged (see the
deferred ``import ollama`` in ``classifier/ollama_backend.py`` for the same issue). Every import
of this package passes through this module, so pre-seeding ``platform``'s uname cache from
WMI-free sources here makes any later ``platform.*()`` call, ours or a third-party library's
(the FAISS loader, the Ollama client), return instantly from the cache.
"""

import sys

if sys.platform == "win32":
    import os
    import platform

    if platform._uname_cache is None:
        _win = sys.getwindowsversion()
        platform._uname_cache = platform.uname_result(
            system="Windows",
            node=os.environ.get("COMPUTERNAME", ""),
            release=str(_win.major),
            version=f"{_win.major}.{_win.minor}.{_win.build}",
            machine=os.environ.get("PROCESSOR_ARCHITECTURE", "AMD64"),
        )
