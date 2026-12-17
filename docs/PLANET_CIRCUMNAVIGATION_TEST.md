# Circuit test

Run `npm run test:planet` and `npm run benchmark:planet`. The latter reports the closure error for 120 steps. Nova starts at +X facing +Z. Each step travels 2πR/120. The integrated world test checks the E → F → W → B → E sequence, accumulated distance, continuous age, bounded memory and final position. No tick sets the pose back to its start. The standalone orbit helper also checks heading, four visited faces and a configurable error tolerance, normally 1e-8 m. Separate tests traverse both poles and integrate 100,000 short steps.

For a visual check open `?planet`, select Nova, click Run and follow the gold trail. At tick 120 expect approximately 201.06 m at radius 32, one circuit and a return to E near 0°, 0°. Pause and Step for exact timing. The counter uses distance. The automated test independently checks the endpoint. See [measurements](PHASE_07_BENCHMARKS.md).
