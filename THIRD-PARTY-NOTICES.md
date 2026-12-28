# Third-party notices

Onyx's 3D Exercise Guide feature uses the following third-party material. All of it is MIT licensed. The fonts are listed under "Fonts".

| Component | Copyright | Where it is in this repo |
|---|---|---|
| [talktofit-3d-exercises](https://github.com/cihataykas/talktofit-3d-exercises) (player source and exercise data), commit `bb23e63e` | Copyright (c) 2026 Mustafa Cihat Aykaş | Player: `src/lib/exercise3d/player/`. Data: `public/exercise-3d/v1/` (five lifts, baked in) and the full set in the hosted data volume, fetched at the pinned commit by `tools/fetch-exercise-data.mjs` (not stored in git). Licence copy: `public/exercise-3d/v1/LICENSE-talktofit-3d-exercises.txt` |
| [gym3d](https://github.com/devteamdrew/gym3d) (gym machine and bench meshes), pinned upstream commit `6d4d3183` | Copyright (c) 2026 devteamdrew | `public/exercise-3d/v1/equipment/gym-*` and the same files in the hosted set. Its licence text ships with the files: `public/exercise-3d/v1/gym3d-LICENSE.txt` and `equipment/gym3d-LICENSE.txt` in the hosted folder |
| [three.js](https://threejs.org) (`three`, used by the player, lazy-loaded) | Copyright (c) 2010-2026 three.js authors | npm dependency; bundled into the lazy 3D Exercise Guide chunk |

## Fonts

Both fonts are licensed under the SIL Open Font License 1.1 and are served from the app's own origin (npm packages `@fontsource/space-grotesk` and `@fontsource/jetbrains-mono`). The licence texts ship with the app in `public/fonts/`.

| Font | Copyright |
|---|---|
| [Space Grotesk](https://github.com/floriankarsten/space-grotesk) | Copyright 2020 The Space Grotesk Project Authors |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | Copyright 2020 The JetBrains Mono Project Authors |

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
