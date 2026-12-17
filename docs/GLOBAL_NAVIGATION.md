# Navigation from observed routes

The ideal Nova test retains parallel transport and 2πR distance. It bypasses terrain and does not measure learned navigation. Fern continues to use frozen Q1 on local sensory observations.

Press Survey while paused and select the new Scout. This controlled explorer reads seven local heading samples of slope and wet ground, with four samples per step. It picks a low-turn, low-rise dry heading or returns when blocked. Each step is at most 1.6 m and 0.05 radians. Up to 32 traversed positions are retained as quantized vectors relative to the moving actor frame. The simulator rotates these private directions using dead reckoning. They move with that actor and never enter public views. At turnaround the planner computes a route over those observed edges once and consumes it in reverse order. Survey is a navigation experiment with frozen needs.

SphericalPathPlanner accepts at most 256 supplied observations and explicitly observed edges. A breadth-first search of connected face groups proposes a corridor. Dijkstra searches within it using arc distance plus four times the absolute elevation difference. The fallback can leave the corridor. Blocked sites, water and avoided biomes can be excluded. The cache holds 32 routes and is invalidated on edge or observation changes. Resource lookup only matches a supplied record. The graph has no world registry. It cannot infer an unseen passage, bridge or resource.

Static terrain and short sensor rays can miss narrow channels. Retracing assumes the observed route remains passable. The graph can replan after updates, but automatic exploration of arbitrary continents, dynamic obstacle prediction, integration of resource goals into Q1 and learned navigation gains remain open.
