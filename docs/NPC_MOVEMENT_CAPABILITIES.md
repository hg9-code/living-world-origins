# Movement profile

The configurable walker object in [terrain.ts](../src/biosphere/terrain.ts) sets a test envelope of 32° slope, 0.30 m step, 0.55 m clearance, 0.50 m wading depth, 0.8 m/s current and nominal 1.6 m/s speed. Grazers wade to 0.36 m. These values separate the authored pass, ford, ridge and deep channel. They are experimental thresholds without physiological calibration.

Directed travel budgets half a nominal movement second per decision, divided by terrain effort and limited by remaining distance. Below 0.02 energy the guide rests. Legacy motor proposals still use their 0.1 m increment. A committed tick is a decision interval, not a calibrated second. Energy and fatigue remain normalized. The profile is reconstructed from actor class, code revision and persisted stride. An active journey overrides ordinary control until arrival or abandonment. Nova is the controlled navigator.
