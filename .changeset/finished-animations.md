---
'@bomb.sh/css': patch
---

Fixes a finished animation when its `animation-delay` or `animation-duration` grows: it stays finished if it still ends in the past and resumes if it doesn't, instead of replaying or freezing
