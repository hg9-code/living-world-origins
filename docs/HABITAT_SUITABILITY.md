# Habitat accounting

For temperature T in °C, plants P and water W in portions, suitability is max(0, 1 − |T − 18|/30) × min(P,W)/3. Carrying capacity is floor(suitability × (P + 30/growthTicks) × area/1000). Each face has area 4πr²/6 in square metres. The scale of 1,000 m² is a scenario parameter without empirical calibration.

The census reports actual density, stocks and summed hunger separately. Capacity limits recruitment only. A favorable face can remain inaccessible behind water. In the stock regression a depleted E face cannot recruit while F spends one portion to recruit under otherwise favorable conditions.
