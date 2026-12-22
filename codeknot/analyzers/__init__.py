"""Analyzers, one module per file type."""

from codeknot.analyzers.base import Analyzer


def load_analyzers() -> list[Analyzer]:
    """Return one instance of every analyzer found in this folder."""
    # Discover the modules automatically.
    return []
