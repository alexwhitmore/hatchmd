"""Takes the UI map out of the worktree (run from its root), so the task shows what a model does without it."""
import re
from pathlib import Path

Path('docs/ui-map.md').unlink()
agents = Path('AGENTS.md')
text = agents.read_text()
# The paragraph that sends readers to the map, and the overlay's mention of it
text = re.sub(r'When a request describes a part of the app loosely.*?\n\n', '', text, flags=re.S)
text = re.sub(r' to see its name in `docs/ui-map.md` and the file and line that drew it[^|]*\|', ' to see the file and line that drew it, click to copy it. |', text)
agents.write_text(text)
assert 'ui-map' not in text, 'AGENTS.md still mentions the map'
