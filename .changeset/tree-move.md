---
'@bomb.sh/css': patch
---

Adds `doc.tree.move(parent, child, ref)`, which moves an element within the document and keeps its animations and transitions, like `moveBefore()`. Removing and inserting one ends them, like browsers do
