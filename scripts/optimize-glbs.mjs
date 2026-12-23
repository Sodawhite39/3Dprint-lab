import fs from 'node:fs/promises';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, quantize, weld, simplify } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;

const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({
    'meshopt.encoder': MeshoptEncoder,
  });

const outDir = '/Users/qianzhang/Documents/guoguo-company/upper-moon-showcase/public/models';
await fs.mkdir(outDir, { recursive: true });

const jobs = [
  ['gyutaro-v2.1.glb', '/Users/qianzhang/Documents/guoguo-company/Gyutaro-X2D/V2.1/print/双镰小怪兽-160mm.glb'],
  ['tanjiro-v5.glb',   '/Users/qianzhang/Documents/guoguo-company/Tanjiro-3EE27365-X2D/EarInlays/kit/预览/160mm_彩色装配.glb'],
];

for (const [outName, srcPath] of jobs) {
  const t0 = Date.now();
  const statIn = await fs.stat(srcPath);
  const doc = await io.read(srcPath);
  const nodeCountBefore = doc.getRoot().listNodes().length;

  await doc.transform(
    dedup(),
    weld({ tolerance: 0.00008 }),
    simplify({
      simplifier: MeshoptSimplifier,
      ratio: 0.42,
      error: 0.00045,
      lockBorder: true,
    }),
    quantize({
      quantizePosition: 14,
      quantizeNormal: 10,
    }),
  );

  doc.createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

  const dstPath = path.join(outDir, outName);
  await io.write(dstPath, doc);
  const statOut = await fs.stat(dstPath);
  const nodeCountAfter = doc.getRoot().listNodes().length;
  console.log(
    `${outName.padEnd(18)} ${(statIn.size / 1e6).toFixed(2)}MB -> ${(statOut.size / 1e6).toFixed(2)}MB ` +
    `(${((1 - statOut.size / statIn.size) * 100).toFixed(1)}% saved) | nodes ${nodeCountBefore}->${nodeCountAfter} | ${Date.now() - t0}ms`
  );
}
