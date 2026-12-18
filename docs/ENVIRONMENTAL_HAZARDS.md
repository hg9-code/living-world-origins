# Exposure model

Each segment takes its maximum sampled risk. Heat is 0.9, cold 0.7, scree 0.45, ice 0.35, ford 0.16 and pass 0.08. Each exposed decision removes 0.008 × risk health and adds half of movement energy to fatigue. Health, energy and fatigue are clamped to [0,1]. Ice and scree increase effort. Scarcity acts through unmet needs. No random falls or injuries are simulated.

Hard barriers override preference. Flooding underfoot stalls the actor and applies bounded exposure until the ford opens. A flooded next cell invalidates the plan before entry. The clock drives the flood schedule independently of the observer. See [river fixtures](RIVER_CROSSING.md).
