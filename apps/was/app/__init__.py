from __future__ import annotations

try:
    import hyperflask.factory as _hf_factory
except ModuleNotFoundError:
    _hf_factory = None

if _hf_factory is not None and getattr(_hf_factory, "app", None) is not None:
    from . import routes  # noqa: F401

