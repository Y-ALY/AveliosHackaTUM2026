# Patient assets

The three v2 figures use the CC0 generated asset files from Kasper Olesen’s CharacterCreator at commit `852e48f316b90a0937234886630e4fb4cdfd1f78`. The upstream license record covers the exact body, textures, hair cards, clothing meshes and numerical rig data used here. The MakeHuman system asset catalog identifies its component artists as `makehuman_system`. The project can redistribute and modify these generated data files under CC0-1.0 with no required attribution. Avelios credits the creators in the manifest. [CharacterCreator generated asset license](https://github.com/kblood/CharacterCreator/blob/852e48f316b90a0937234886630e4fb4cdfd1f78/LICENSE-NOTES.md) · [MakeHuman CC0 system assets](https://www.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html)

| Character | Component files in upstream `output/` | Changes in Avelios |
| --- | --- | --- |
| Nora | `base_body.glb`, `hair_braid01.glb`, `clothing_dress.glb` | Narrower nose and chin, adult body morph, fitted dress and brown hair |
| Lena | `base_body.glb`, `hair_ponytail01.glb`, `clothing_tshirt.glb`, `clothing_shorts.glb` | Different face proportions and physique, tied hair, knit T-shirt and shorts |
| Sam | `base_body.glb`, `hair_short04.glb`, `clothing_shirt.glb`, `clothing_shorts.glb` | Broader jaw and build, cropped shirt sleeves, short hair and shorts |

All three use the upstream body’s skin albedo and normal maps, textured iris, sclera and cornea, eyebrows, eyelashes and mouth detail. The GLB uses glTF base-color slots for sRGB textures and non-color slots for normal data. The build uses the upstream `base_body.joints.json` for shape-dependent bone offsets and `clothing.json` for coverage masks. The exporter is original to this repository. Covered skin faces are removed before export so the rendered clothing surface is also the clinical surface. All figures share floor origin, metres, `+Y` up, `+Z` front and anatomical left at `+X`. The static body pose keeps wrists, ankles and shoulders reachable. Face-only morph keys drive eyelid blinks. The portrait adds small idle and speech-associated pose cues. Phoneme synchronization and rigged limb animation are outside this export.

The baseline procedural GLBs are small and simple to pick, with primitive faces, hands and uniform materials. A direct MPFB build would use the same CC0 anatomy and require separately acquiring the clothing, hair and skin pack, whose two mirrors returned HTTP 403 in this environment. The CharacterCreator outputs provide the inspected MakeHuman geometry and textured material components under explicit per-file redistribution terms. This pipeline uses those data and the locally available Blender exporter.

## Re-export and validate

Use Blender 4.3.2 for the reference build. From this checkout:

```sh
git clone https://github.com/kblood/CharacterCreator.git /tmp/avelios-cc
git -C /tmp/avelios-cc checkout 852e48f316b90a0937234886630e4fb4cdfd1f78
blender -b --python-exit-code 1 --python scripts/export_exam_patients.py -- /tmp/avelios-cc/output
npm run validate:assets
```

The exporter also accepts separate `--output` and `--landmarks` directories. It bakes the morphed neutral pose, fits the garments, transfers formal glTF textures and tangent data, updates asset checksums, and writes the private landmark maps. Its projection and coverage rules are reviewed against the actual browser screenshots in [verification](verification/README.md). Each v2 GLB contains all of its textures. The existing Three.js GLTFLoader can load the files without an additional decoder. The viewer loads the selected file on demand, uses a generated studio environment and contact shadow, and releases geometry, textures and the WebGL context when unmounted.

The v1 GLBs and case files remain available for explicit historical version requests. `scripts/generate_patient.py` regenerates those proxies. Update checksums and recalibrate the private contact map whenever an exported patient’s geometry or neutral pose changes. Two reference-toolchain exports had identical geometry and calibration and differed by about 0.0001 in one tangent component per GLB. Treat the generated manifest as the checksum record for its particular export.
