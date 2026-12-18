# Procedural model generation

The pine and oak families use tapered trunks, bent branches, twigs and individual three-dimensional folded leaves. Two stable variants per family differ in branch placement, size and silhouettes. Matching LODs share a core branch graph and reduce radial segments and leaf density. The grass, broadleaf, shrub and berry models use angled foliage and tapered stems. Berries and stems are visible geometry.

Rock layers use irregular radial samples and segmented height profiles. Stones, boulders, talus and cliff modules use different proportions and numbers of formations. Logs and branches use asymmetric tapered forks and exposed wood ends. Neither bark nor foliage requires a network texture download.

The PBR library includes bark, leaves, soil, grass, stone, sand, rock and wood, with additional humanoid and fruit materials. Blender exports nonmetallic base colors, roughness and packed tileable tangent-space normal PNGs. There is no ambient occlusion bake or texture compression.
