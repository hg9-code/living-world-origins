# GLB export

The generator was exercised with Blender 4.3.2 and Node 24. Run from the repository root with Blender on PATH.

```sh
npm run assets:generate
npm run assets:validate
npm run build
npm run preview
```

`npm run assets:generate -- -- --seed 73021 --out /tmp/origins-library` selects an isolated output directory. Validate it with `npm run assets:validate -- /tmp/origins-library`. Rebuilding with the same Blender version and seed reproduces the model parameters. Byte equality across exporter versions is outside the contract. The packaged root uses seed 73021.

The generator exports glTF 2.0 binary, using metres and Y up. Geometry stays in a Blender Z-up staging frame until export. Normals, UVs and packed PNG normal maps ship with the model. Skinned models retain joint weights and the animation library from Blender's NLA tracks. No runtime network downloads or Blender-based startup are needed.
