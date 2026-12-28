# Third-party notices

Onyx's 3D Exercise Guide feature uses the following third-party material. All of it is MIT licensed.

| Component | Copyright | Where it is in this repo |
|---|---|---|
| [talktofit-3d-exercises](https://github.com/cihataykas/talktofit-3d-exercises) (player source and exercise data), commit `bb23e63e` | Copyright (c) 2026 Mustafa Cihat Aykaş | Player: `src/lib/exercise3d/player/`. Data: `public/exercise-3d/v1/` (five lifts, baked in) and the full set in the hosted data volume, fetched at the pinned commit by `tools/fetch-exercise-data.mjs` (not stored in git). Licence copy: `public/exercise-3d/v1/LICENSE-talktofit-3d-exercises.txt` |
| [gym3d](https://github.com/devteamdrew/gym3d) (gym machine and bench meshes), pinned upstream commit `6d4d3183` | Copyright (c) 2026 devteamdrew | `public/exercise-3d/v1/equipment/gym-*` and the same files in the hosted set. Its licence text ships with the files: `public/exercise-3d/v1/gym3d-LICENSE.txt` and `equipment/gym3d-LICENSE.txt` in the hosted folder |
| [three.js](https://threejs.org) (`three`, used by the player, lazy-loaded) | Copyright (c) 2010-2026 three.js authors | npm dependency; bundled into the lazy 3D Exercise Guide chunk |

## Provenance of the exercise data (summary from the upstream project)

- Movements, muscle areas, wrong forms and generated equipment are written as code by the library owner. No video, animation or motion capture was used as input.
- Gym machines and benches come from gym3d (above), exported and scaled by the upstream project.
- Body models and skins are the library owner's own models, published under the library's MIT licence.
- Body segment masses use a published anthropometric table (Winter, Biomechanics and Motor Control of Human Movement).

## MIT License text

The same licence text applies to each component above, with the copyright line from the table.

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
