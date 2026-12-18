# Thermal selection experiment

The contribution weight for eligible adults is max(0, 1 − |T − preferred|/20). A zero total yields no recruit. Neutral mode assigns equal weights. The paired test uses two fed adults, thermal values 0.1 and 0.9, zero mutation, one slot and seeds 101–300. Run `npm run eval:ecology`.

|Temperature|Warm parent selected|Neutral control|
|---|---:|---:|
|9 °C|28/200|100/200|
|27 °C|172/200|100/200|

The direction follows the specified contribution function. This checks the mechanism. It cannot establish long-term fitness in new climates.
