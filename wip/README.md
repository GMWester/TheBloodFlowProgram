# Work waiting to be published

Module work from a Claude Code session, kept here until it is pushed to the module branches
(those pushes need the owner's go-ahead). Each bundle holds only the new commits on top of the
published branch:

| Bundle | Branch | Based on |
| --- | --- | --- |
| `bloodreencoder-1.4.0.bundle` | `bloodreencoder` | the published `bloodreencoder` (1.3.0) |
| `bloodextractor-1.0.0.bundle` | `bloodextractor` (new module, orphan branch) | nothing: the whole branch |
| `bleedinggallery-1.5.0.bundle` | `bleedinggallery` | the published `bleedinggallery` (1.4.2) |
| `bloodmedia-1.1.0.bundle` | `bloodmedia` | the published `bloodmedia` (1.0.4) |

To publish one: `git fetch wip/<file>.bundle <ref>:<branch>` (`git bundle list-heads` shows the
ref), check it, push the branch, then delete this folder.
