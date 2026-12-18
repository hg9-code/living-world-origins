# Bounded navigation

[Journey processing](../src/biosphere/navigation.ts) combines a face and angular frontier heuristic, Dijkstra search over remembered corridors and immediate checks against current geometry. Directed actors receive a waypoint and use exact cell localization. The local scan expands four cardinal hops, stopping expansion at cliffs, ridges and rocks. This is a simplified omnidirectional terrain sensor. It is separate from visual object perception. The policy never receives a global hazard map or debug layer.

Private storage retains up to 100 packed landmark observations, 16 rejected cells, the current corridor, maximum experienced risk and a 48-search budget per assignment. A new browser goal retains that actor's observations and risk. The next edge is checked again. Unknown cells are exploration frontiers. An observed impossible goal yields DESTINATION_UNREACHABLE. A lack of known exits yields NO_SAFE_ROUTE. A partial corridor or exhausted budget cannot prove global disconnection.

Effort = 1 + roughness + effective depth + slope/30. Estimated time = distance × effort / speed. Energy = min(1, 0.004 × distance × effort / efficiency). Search scores a nominal metre per edge using time + 10 × energy + risk × (1 + 8 × retained exposure). Travel charges actual segment length. Impassable edges are excluded before scoring.

Experience changes the risk penalty through a maximum statistic. This is a simple personal heuristic, separate from the existing learned Q table. Directed movement updates private spatial orientation when a mind is present. No claim of optimal routing, a learned global map or a trained navigation network follows.
