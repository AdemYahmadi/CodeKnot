"""Analyzers, one module per file type."""

import importlib
import pkgutil

from app.analyzers.base import Analyzer


def load_analyzers() -> list[Analyzer]:
    """Return one instance of every analyzer found in this folder."""
    for module in pkgutil.iter_modules(__path__):
        importlib.import_module(f"{__name__}.{module.name}")
    return [analyzer() for analyzer in Analyzer.__subclasses__()]
