"""Surface candidates from the actual high-LOD mesh in local metres."""
import math
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def candidates(asset, mesh, interaction, bones):
    tree = asset.startswith(('pine-', 'oak-'))
    rock = asset.startswith(('cliff-', 'boulder-'))
    log = asset.startswith('log-')
    if not (tree or rock or log):
        return interaction
    lattice = BVHTree.FromPolygons([v.co for v in mesh.vertices], [p.vertices[:] for p in mesh.polygons], all_triangles=True)
    a = max(v.co.z for v in mesh.vertices)
    arm = sum((Vector(bones[j][0])-Vector(bones[j][1])).length for j in ('upper_arm.R','forearm.R'))
    leg = sum((Vector(bones[j][0])-Vector(bones[j][1])).length for j in ('thigh.R','shin.R'))
    targets = []
    if tree:
        for i in range(math.ceil(min(a*.65,3.8)/.43)):
            y = .37+i*.43
            targets.extend([
                ('handhold',(.16,-.45,y)),
                ('foot-support',(-.12,-.42,y)),
            ])
        branch_height=a*.48
        targets += [('branch-support',(.62,-.23,branch_height)),
                    ('observation',(.57,-.32,branch_height))]
    elif rock:
        for index in range(math.ceil(min(a,3.6)/.43)):
            y = .19+index*.43
            targets += [('handhold',(.15,-.63,y)),('foot-support',(-.13,-.54,y))]
        targets += [('ledge',(.35,0,a+.05))]
    else:
        targets += [('step-over',(0,0,a+.1)),('vault',(.39,0,a+.1))]
    def gltf(v):
        return [round(x,6) for x in (v.x,v.z,-v.y)]
    surface = []
    for kind, point in targets:
        p, normal, _, _ = lattice.find_nearest(Vector(point))
        if p is None:
            raise ValueError(f'No surface for {asset} {kind}')
        reach = arm if kind in ('handhold','ledge','vault') else leg
        # Nominal adjacent limb origin. This is a geometric envelope, not IK.
        origin = p + normal * (reach*.6)
        surface.append({'kind':kind,'position':gltf(p),'normal':gltf(normal),
                        'limbOrigin':gltf(origin),'maxReach':round(reach,6)})
    return {**interaction,'surfaceCandidates':surface}
