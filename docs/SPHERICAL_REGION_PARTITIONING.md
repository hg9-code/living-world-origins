# Spherical partition

A latitude grid pinches at the poles. An icosahedral hierarchy adds more ownership boundaries than this experiment needs. Six cube directions give four edge neighbours per cell and simple deterministic membership, at the cost of coarse load balancing.

Choose the maximum dot product against +X, -X, +Y, -Y, +Z, -Z, with ties going to the first face in E W N S F B order. Edges are arcs on the sphere. Adjacent axes are orthogonal. Neither projection to a flat cube nor clamping to a face occurs during movement. B as a face means negative Z. The peer labelled worker B leases the selected face, by default F, positive Z. Ownership changes never rotate the navigation frame.
