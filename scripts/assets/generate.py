"""Generate original metre-scale, Z-up Blender meshes and export Y-up GLBs."""
import argparse
import json
import math
from pathlib import Path
import random
import sys
import bpy
from mathutils import Euler, Vector
sys.dont_write_bytecode = True
sys.path.insert(0,str(Path(__file__).parent))
from motion import CLIPS as NEW_MOTION, FRAMES, pose_channels
from anchors import candidates

MATERIALS = {
    'Bark': ((.17, .087, .035), .91, .26),
    'Leaves': ((.15, .31, .052), .71, .11),
    'Soil': ((.235, .138, .071), .96, .18),
    'Grass': ((.20, .37, .069), .84, .10),
    'Stone': ((.27, .29, .26), .81, .21),
    'Sand': ((.55, .42, .24), .94, .08),
    'Rock': ((.33, .29, .25), .87, .27),
    'Wood': ((.50, .26, .115), .83, .20),
    'Fruit': ((.44, .078, .04), .53, .05),
    'Skin': ((.45, .25, .156), .63, .05),
    'Linen': ((.22, .40, .37), .87, .12),
    'Leather': ((.12, .071, .039), .79, .10),
    'Hair': ((.073, .038, .022), .74, .10),
    'Eye': ((.069, .11, .073), .44, .01),
    # Alpine vegetation (Phase 12A.1R.2-OPT.4R.4-M1).
    'PetalWarm': ((.80, .62, .08), .62, .04),
    'PetalCool': ((.36, .22, .66), .60, .04),
    'Pollen': ((.86, .55, .07), .70, .03),
    'Moss': ((.12, .25, .06), .93, .22),
    'Needles': ((.05, .16, .07), .78, .12),
    'DryGrass': ((.47, .40, .20), .88, .09),
    # Vessels and cargo (Phase 12A.1R.2-OPT.4R.4-M2).
    'Planks': ((.36, .20, .085), .78, .24),
    'Canvas': ((.80, .74, .60), .90, .07),
    'Rope': ((.46, .36, .21), .95, .16),
}
LEVELS = {'high': (12, 34), 'medium': (8, 20), 'low': (5, 9)}
CLIPS = ('IDLE WALK RUN SPRINT CROUCH CRAWL STEP_OVER JUMP_PREPARE JUMP_TAKEOFF '
         'JUMP_AIRBORNE JUMP_LANDING RUNNING_JUMP_APPROACH CLIMB_TREE CLIMB_ROCK '
         'CLIMB_CLIFF HANG PULL_UP DESCEND LOOK_AROUND OBSERVE REST RECOVER').split()


def materials():
    result = {}
    for name, (color, roughness, amount) in MATERIALS.items():
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        mat.diffuse_color = (*color, 1)
        shader = mat.node_tree.nodes.get('Principled BSDF')
        shader.inputs['Base Color'].default_value = (*color, 1)
        shader.inputs['Roughness'].default_value = roughness
        shader.inputs['Metallic'].default_value = 0
        image = bpy.data.images.new(name + ' grain', width=32, height=32, alpha=False)
        image.colorspace_settings.name = 'Non-Color'
        pixels = []
        for y in range(32):
            for x in range(32):
                u, v = x * math.tau / 32, y * math.tau / 32
                dx = amount * math.sin(5*u + math.sin(3*v))*math.cos(2*v)
                dy = amount * math.sin(3*v + 2*u) * .55
                pixels.extend((.5+dx*.5, .5+dy*.5, .5+.5*math.sqrt(1-dx*dx-dy*dy), 1))
        image.pixels[:] = pixels
        image.pack()
        tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
        tex.image = image
        normal = mat.node_tree.nodes.new('ShaderNodeNormalMap')
        mat.node_tree.links.new(tex.outputs['Color'], normal.inputs['Color'])
        mat.node_tree.links.new(normal.outputs['Normal'], shader.inputs['Normal'])
        result[name] = mat
    return result


class Mesh:
    def __init__(self):
        self.vertices, self.faces, self.tags, self.uv, self.weights = [], [], [], [], []

    def vertex(self, point, uv, weight=None):
        self.vertices.append(tuple(point))
        self.uv.append(uv)
        self.weights.append(weight)
        return len(self.vertices)-1

    def face(self, indices, mat, smooth=True):
        self.faces.append(indices)
        self.tags.append((mat,smooth))

    def tube(self, points, radii, sides, mat, rng, roughness=.08, weights=None, aspect=1):
        local_rng = random.Random(rng.getrandbits(32))
        rings = []
        for n, (point, radius) in enumerate(zip(points, radii)):
            center = Vector(point)
            axis = (Vector(points[min(n+1,len(points)-1)])-Vector(points[max(0,n-1)])).normalized()
            guide = Vector((1,0,0)) if abs(axis.x)<.85 else Vector((0,1,0))
            right = axis.cross(guide).normalized()
            up = axis.cross(right)
            row = []
            for j in range(sides):
                theta = math.tau*j/sides
                thickness = radius*(1+roughness*local_rng.uniform(-1,1))
                row.append(self.vertex(center+thickness*(right*math.cos(theta)+up*math.sin(theta)*aspect),
                                       (j/sides,n/(len(points)-1)), weights[n] if weights else None))
            rings.append(row)
        for lower, upper in zip(rings, rings[1:]):
            for j in range(sides):
                k = (j+1)%sides
                self.face((lower[j],lower[k],upper[k],upper[j]),mat)
        self.face(tuple(reversed(rings[0])),mat)
        self.face(tuple(rings[-1]),mat)

    def leaf(self, base, direction, length, width, material):
        d = Vector(direction).normalized()
        perpendicular = d.cross(Vector((0,0,1))).normalized()
        if perpendicular.length < .1:
            perpendicular = Vector((1,0,0))
        start = Vector(base)
        uvs = [(0,.5),(.48,0),(.48,.5),(.48,1),(1,.5)]
        points = [start, start+d*length*.48-perpendicular*width,
                  start+d*length*.48+Vector((0,0,width*.23)),
                  start+d*length*.48+perpendicular*width, start+d*length]
        a,b,c,e,t = [self.vertex(p,uv) for p,uv in zip(points,uvs)]
        triangles = [(a,b,c),(a,c,e),(b,t,c),(c,t,e)]
        for triangle in triangles:
            self.face(triangle,material)

    def build(self, name, mats):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        names = list(dict.fromkeys(tag[0] for tag in self.tags))
        for material in names:
            mesh.materials.append(mats[material])
        layer = mesh.uv_layers.new(name='SurfaceUV')
        for polygon, (material,smooth) in zip(mesh.polygons,self.tags):
            polygon.material_index = names.index(material)
            polygon.use_smooth = smooth
            wrap = max(self.uv[v][0] for v in polygon.vertices) > .73 and min(self.uv[v][0] for v in polygon.vertices) == 0
            cap = len({self.uv[v][1] for v in polygon.vertices}) == 1
            for index, loop in enumerate(polygon.loop_indices):
                u,v = self.uv[mesh.loops[loop].vertex_index]
                if cap:
                    angle = math.tau * index / len(polygon.vertices)
                    u,v = .5+.48*math.cos(angle), .5+.48*math.sin(angle)
                elif wrap and u == 0:
                    u = 1
                layer.data[loop].uv = (u,v)
        # glTF tangents require triangles. Apply before adding vertex groups.
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        triangulation = obj.modifiers.new('Export triangulation','TRIANGULATE')
        bpy.ops.object.modifier_apply(modifier=triangulation.name)
        obj.select_set(False)
        return obj, names


def tree(mesh, rng, sides, detail, species, variant):
    size = ((6.2 if species=='pine' else 5.4) * (1 if variant==1 else 1.17))
    trunk = [(0,0,0),(.03,-.04,.2),(-.11,.07,size*.34),(.10,.09,size*.69),(.18,.01,size)]
    mesh.tube(trunk,[.34,.235,.17,.092,.012],sides,'Bark',rng,.14)
    branch_count = 13 if species=='pine' else 9
    for b in range(branch_count):
        crown = b/(branch_count-1)
        yaw = b*2.39996+rng.uniform(-.24,.24)
        radial = Vector((math.cos(yaw),math.sin(yaw),0))
        base = Vector((.04,.04,size*(.27+crown*.65)))
        length = ((1.85*(1-crown*.82)) if species=='pine' else 1.65*(.72+.3*math.sin(crown*math.pi)))
        rise = -.10 if species=='pine' else .94
        joint = base+radial*(length*.50)+Vector((0,0,rise*.46))
        tip = base+radial*length+Vector((0,0,rise))
        mesh.tube([base,joint,tip],[.085*(1-crown*.65),.046,.009],max(5,sides-3),'Bark',rng)
        for j in range(3):
            angle = yaw+(-1 if j%2 else 1)*(.5+j*.23)
            twig = Vector((math.cos(angle),math.sin(angle),.37 if species=='oak' else .13))
            origin = joint.lerp(tip,j*.34)
            end = origin+twig*length*.45
            mesh.tube([origin,end],[.029,.006],max(5,sides-4),'Bark',rng)
            leaf_rng = random.Random(rng.getrandbits(32))
            for k in range(detail):
                a = leaf_rng.uniform(0,math.tau)
                direction = (math.cos(a),math.sin(a),leaf_rng.uniform(-.49,.78))
                position = origin.lerp(end,leaf_rng.uniform(.25,1))+Vector([leaf_rng.uniform(-.17,.17) for _ in range(3)])
                mesh.leaf(position,direction,leaf_rng.uniform(.20,.42),(.101 if species=='oak' else .044),'Leaves')
    return {'shape':'capsule','from':[0,0,0],'to':[.10,size*.72,-.09],'radius':.24}, {
        'candidate':True,'climbable':True,'anchors':[[.09,size*.38,0],[.12,size*.57,0]]}


def stone(mesh,rng,sides,width,depth,high,x,y,mat, layers=6, accent='Stone'):
    rings=[]
    for row in range(layers):
        t=row/(layers-1)
        shape=max(.08, math.sin(math.pi*(.10+.88*t))**.45)
        ring=[]
        for j in range(sides):
            a=math.tau*j/sides
            radius=shape*(1+.18*math.sin(3*a+row*.43)+rng.uniform(-.11,.11))
            ring.append(mesh.vertex((x+math.cos(a)*radius*width/2+t*.14*width,
                                     y+math.sin(a)*radius*depth/2,
                                     max(0,high*(t+rng.uniform(-.06,.06)))),(j/sides,t)))
        rings.append(ring)
    for lower,upper in zip(rings,rings[1:]):
        for j in range(sides):
            k=(j+1)%sides
            mesh.face((lower[j],lower[k],upper[j]), mat)
            mesh.face((upper[j],lower[k],upper[k]), accent if rng.random()<.30 else mat)
    mesh.face(tuple(reversed(rings[0])),mat)
    mesh.face(tuple(rings[-1]),mat)


def nature(mesh,rng,sides,detail,kind,variant):
    if kind in ('pine','oak'):
        return tree(mesh,rng,sides,detail,kind,variant)
    if kind in ('stone','boulder','talus','cliff'):
        w,d,h,count = {'stone':(.40,.27,.25,1),'boulder':(1.9,1.42,1.33,1),
                       'talus':(1.6,1.30,1.02,6),'cliff':(3.2,1.75,4.0,4)}[kind]
        for j in range(count):
            angle=j*2.39996
            stone(mesh,rng,sides,w*(1 if not j else rng.uniform(.26,.65)),
                  d*(1 if not j else .44),h*(1 if not j else rng.uniform(.36,1)),
                  math.cos(angle)*j*w*.12,math.sin(angle)*j*d*.16,'Sand' if kind=='stone' else 'Rock',max(4,sides//2))
        return (None if kind=='stone' else {'shape':'bounds','padding':.04}), (
          {'candidate':True,'climbable':True,'anchors':[[0,h*.36,0],[0,h*.66,0]]}
          if kind in ('cliff','boulder') else {'candidate':False,'anchors':[]})
    if kind in ('log','branch'):
        end = 2.8 if kind=='log' else 1.12
        r = .27 if kind=='log' else .084
        mesh.tube([(-end/2,0,r),(0,.14,r*.89),(end/2,.01,r*.81)],[r,r*.91,r*.78],sides,'Bark',rng,.2)
        mesh.tube([(end/2,.01,r*.81),(end/2+.011,.01,r*.81)],[r*.71,r*.68],sides,'Wood',rng,.04)
        for n in range(3):
            loc = (n-1)*end*.29
            mesh.tube([(loc,.04,r),(loc+.13,.22,r*1.6),(loc+.27,.37,r*1.24)],[r*.42,r*.27,r*.12],sides,'Bark',rng)
        return ({'shape':'capsule','from':[-end/2,r,0],'to':[end/2,r*.81,-.01],'radius':r}
                if kind=='log' else None), {'candidate':True,'graspable':True,'anchors':[[0,r*1.5,0]]}
    if kind in ('flower','alpine-shrub','cushion','tussock'):
        return alpine(mesh,rng,sides,detail,kind,variant)
    for i in range(detail):
        a=rng.uniform(0,math.tau)
        x,y=rng.uniform(-.31,.31),rng.uniform(-.31,.31)
        if kind=='grass':
            mesh.leaf((x,y,0),(.3*math.cos(a),.3*math.sin(a),1),rng.uniform(.14,.51),.019,'Grass')
        else:
            h=rng.uniform(.15,.83 if kind=='shrub' else .43)
            if i < 4:
                a = i * math.pi / 2
                x,y = .31*math.cos(a), .31*math.sin(a)
            tip=(x+math.cos(a)*.23,y+math.sin(a)*.23,h)
            if i%3==0:
                mesh.tube([(x*.4,y*.4,0),tip],[.012,.003],5,'Wood',rng)
            mesh.leaf(tip,(math.cos(a),math.sin(a),.24),.32 if i<4 else rng.uniform(.12,.32),
                      .077 if kind=='broadleaf' else .039,'Leaves')
            if kind=='berry' and i%6==0:
                stone(mesh,rng,6,.067,.067,.062,*tip[:2],'Fruit',4)
                for n in range(len(mesh.vertices)-24,len(mesh.vertices)):
                    a1,b1,c1=mesh.vertices[n]
                    mesh.vertices[n]=(a1,b1,c1+tip[2])
    if kind=='grass':
        stone(mesh,rng,sides,.85,.67,.085,0,0,'Soil',4)
    return None, {'candidate':kind=='berry','edibleCandidate':kind=='berry','anchors':[[0,.27,0]] if kind=='berry' else []}


def lift(mesh, start, dz):
    for n in range(start, len(mesh.vertices)):
        a, b, c = mesh.vertices[n]
        mesh.vertices[n] = (a, b, c + dz)


def alpine(mesh, rng, sides, detail, kind, variant):
    """Low alpine plants (M1): every base sits at z = 0 (never floating)."""
    # One layout per asset (the entry seed), shared by all LODs, so the
    # three LODs keep the same silhouette and bounds; detail only thins.
    layout = random.Random(rng.getrandbits(32))
    if kind == 'flower':
        # Basal rosette, slender stems and five-petal heads (warm / cool).
        petal = 'PetalWarm' if variant == 1 else 'PetalCool'
        rosette = [(i * math.tau / 8 + layout.uniform(-.2, .2), layout.uniform(.08, .14)) for i in range(8)]
        for a, length in rosette[:max(4, detail // 4)]:
            mesh.leaf((0, 0, .004), (math.cos(a), math.sin(a), .18), length, .028, 'Leaves')
        stems = []
        for i in range(7):
            a = i * math.tau / 7 + layout.uniform(-.3, .3)
            r = .16 if i < 4 else layout.uniform(.03, .13)
            stems.append((a, r, layout.uniform(.14, .27), [layout.uniform(-.15, .15) for _ in range(6)]))
        petals = 6 if detail > 20 else 4 if detail > 9 else 3
        for a, r, h, jitter in stems:
            x, y = r * math.cos(a), r * math.sin(a)
            tip = (x * 1.25, y * 1.25, h)
            mesh.tube([(x * .3, y * .3, 0), (x, y, h * .55), tip], [.006, .005, .003], 4 if detail > 20 else 3, 'Grass', rng, .05)
            for k in range(petals):
                b = k * math.tau / petals + jitter[k]
                mesh.leaf(tip, (math.cos(b), math.sin(b), .35), .04, .02, petal)
            start = len(mesh.vertices)
            stone(mesh, rng, 4, .016, .016, .012, tip[0], tip[1], 'Pollen', 3, 'Pollen')
            lift(mesh, start, tip[2] - .002)
        return None, {'candidate': False, 'anchors': []}
    if kind == 'alpine-shrub':
        # Dwarf mountain shrub: a low mound of spreading woody stems
        # carrying dense needle clusters (one always at each stem tip).
        stems = []
        for i in range(6):
            a = i * math.tau / 6 + layout.uniform(-.25, .25)
            stems.append((a, layout.uniform(.3, .44), layout.uniform(.18, .32)))
        clusters = max(2, detail // 6)
        for a, reach, h in stems:
            pts = [(0, 0, 0), (math.cos(a) * reach * .4, math.sin(a) * reach * .4, h * .7),
                   (math.cos(a) * reach, math.sin(a) * reach, h)]
            mesh.tube(pts, [.024, .015, .007], max(3, sides // 3), 'Bark', rng, .15)
            for k in range(clusters):
                t = 1 if k == 0 else layout.uniform(.25, .9)
                p = (pts[1][0] + (pts[2][0] - pts[1][0]) * t, pts[1][1] + (pts[2][1] - pts[1][1]) * t,
                     pts[1][2] + (pts[2][2] - pts[1][2]) * t)
                for m in range(3):
                    b = a + (m - 1) * 1.1
                    mesh.leaf(p, (math.cos(b), math.sin(b), .6), .12, .03, 'Needles')
        return None, {'candidate': False, 'anchors': []}
    if kind == 'cushion':
        # Cushion plant: a flattened moss dome dotted with tiny flowers.
        stone(mesh, rng, sides, .52, .44, .13, 0, 0, 'Moss', max(4, sides // 2), 'Grass')
        for i in range(max(4, detail // 3)):
            a = rng.uniform(0, math.tau)
            r = rng.uniform(0, .17)
            x, y = r * math.cos(a), r * .85 * math.sin(a)
            start = len(mesh.vertices)
            dot_mat = 'PetalCool' if i % 3 else 'PetalWarm'
            stone(mesh, rng, 4, .028, .028, .016, x, y, dot_mat, 3, dot_mat)
            lift(mesh, start, .13 * max(0.15, 1 - (r / .26) ** 2) - .006)
        return None, {'candidate': False, 'anchors': []}
    # Tussock: a dense grass cluster, green blades over dry straw.
    blades = int(detail * 1.6)
    for i in range(blades):
        a = rng.uniform(0, math.tau)
        r = rng.uniform(0, .09)
        x, y = r * math.cos(a), r * math.sin(a)
        lean = rng.uniform(.25, .7)
        mesh.leaf((x, y, 0), (lean * math.cos(a), lean * math.sin(a), 1), rng.uniform(.26, .6), .016,
                  'DryGrass' if i % 3 == 0 else 'Grass')
    return None, {'candidate': False, 'anchors': []}


def humanoid(mesh, rng, sides):
    bones = {}
    def bone(name, head, tail, parent=None):
        bones[name] = (head,tail,parent)
    bone('pelvis',(0,0,.91),(0,0,1.02))
    bone('spine',(0,0,1.02),(0,0,1.37),'pelvis')
    bone('neck',(0,0,1.37),(0,0,1.53),'spine')
    bone('head',(0,0,1.53),(0,0,1.73),'neck')

    def body(points,radii,mat,weights,aspect=1):
        mesh.tube(points,radii,sides,mat,rng,.025,weights,aspect)
    body([(0,0,z) for z in [.87,.93,1.04,1.19,1.32,1.42,1.45]],
         [.142,.161,.129,.143,.177,.177,.106],'Linen',
         [{'pelvis':1}]*2+[{'pelvis':.55,'spine':.45}]+[{'spine':1}]*4,1.42)
    body([(0,0,z) for z in [1.40,1.48,1.53]],[.071,.058,.063],'Skin',[{'neck':1}]*3)
    body([(0,y,z) for y,z in [(-.022,1.51),(-.036,1.55),(-.012,1.60),(.005,1.66),(.012,1.72),(0,1.76)]],
         [.034,.069,.086,.090,.079,.034],'Skin',[{'head':1}]*6,.89)
    body([(0,.018,z) for z in [1.64,1.71,1.762,1.786]],[.088,.094,.072,.022],'Hair',[{'head':1}]*4)
    for sign,label in [(-1,'L'),(1,'R')]:
        shoulder=(sign*.199,0,1.39)
        elbow=(sign*.297,-.013,1.11)
        wrist=(sign*.323,-.06,.883)
        hip=(sign*.089,0,.91)
        knee=(sign*.098,-.035,.488)
        ankle=(sign*.108,0,.093)
        arm,fore,hand = [part+'.'+label for part in ('upper_arm','forearm','hand')]
        leg,shin,foot = [part+'.'+label for part in ('thigh','shin','foot')]
        scap='shoulder.'+label
        bone(scap,(sign*.065,0,1.365),shoulder,'spine')
        bone(arm,shoulder,elbow,scap)
        bone(fore,elbow,wrist,arm)
        bone(hand,wrist,(sign*.330,-.078,.796),fore)
        bone(leg,hip,knee,'pelvis')
        bone(shin,knee,ankle,leg)
        bone(foot,ankle,(sign*.108,-.13,.052),shin)
        body([shoulder,tuple(Vector(shoulder).lerp(elbow,.3)),elbow],
             [.072,.060,.038],'Linen',[{scap:.25,arm:.75},{arm:1},{arm:.5,fore:.5}])
        body([elbow,tuple(Vector(elbow).lerp(wrist,.35)),wrist],
             [.038,.046,.026],'Skin',[{arm:.5,fore:.5},{fore:1},{fore:.5,hand:.5}])
        body([wrist,(sign*.330,-.069,.836),(sign*.330,-.08,.793)],
             [.027,.034,.015],'Skin',[{hand:1}]*3,.7)
        body([hip,(sign*.093,.013,.78),knee,(sign*.10,.006,.326),ankle],
             [.085,.081,.055,.064,.034],'Leather',[{leg:1},{leg:1},{leg:.5,shin:.5},{shin:1},{shin:.6,foot:.4}])
        body([(sign*.108,.063,.041),(sign*.108,0,.049),(sign*.108,-.108,.039),(sign*.108,-.155,.035)],
             [.033,.060,.046,.031],'Leather',[{foot:1}]*4,.83)
        eye=(sign*.032,-.078,1.642)
        body([eye,(eye[0],-.092,eye[2]),(eye[0],-.096,eye[2])],[.009,.008,.003],'Eye',[{'head':1}]*3)
    body([(0,-.071,1.645),(0,-.101,1.612),(0,-.092,1.588)],
         [.018,.017,.011],'Skin',[{'head':1}]*3)
    return bones


def skin(obj, mesh, bones):
    armature = bpy.data.armatures.new('Origins humanoid skeleton')
    rig = bpy.data.objects.new('Humanoid rig',armature)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name,(head,tail,parent) in bones.items():
        bone=armature.edit_bones.new(name)
        bone.head,bone.tail=head,tail
        if parent:
            bone.parent=armature.edit_bones[parent]
            bone.use_connect=(bone.head-bone.parent.tail).length < .00001
    bpy.ops.object.mode_set(mode='OBJECT')
    groups={name:obj.vertex_groups.new(name=name) for name in bones}
    for index,weights in enumerate(mesh.weights):
        for name,weight in weights.items():
            groups[name].add([index],weight,'REPLACE')
    mod=obj.modifiers.new('Skin','ARMATURE')
    mod.object=rig

    for clip in CLIPS:
        action=bpy.data.actions.new(clip)
        rig.animation_data_create()
        rig.animation_data.action=action
        frames= {**FRAMES,'IDLE':72,'WALK':36,'RUN':25,'SPRINT':20,'CROUCH':40,
                 'LOOK_AROUND':64,'OBSERVE':66,'REST':80,'RECOVER':52}[clip]
        keys = len(NEW_MOTION[clip]) if clip in NEW_MOTION else 5
        for key in range(keys):
            frame = round(frames*key/(keys-1))
            height, channels = pose_channels(clip,key) if clip in NEW_MOTION else (0,{})
            phase=math.tau*frame/frames
            wave=math.sin(phase)
            profile=1-math.cos(phase)
            stride={'WALK':.52,'RUN':.81,'SPRINT':1.10}.get(clip,0)
            for name in bones:
                pose=rig.pose.bones[name]
                pose.rotation_mode='XYZ'
                pose.rotation_euler=(0,0,0)
                pose.location=(0,0,0)
                side=1 if name.endswith('.L') else -1
                if clip in NEW_MOTION:
                    rest = pose.bone.matrix_local.to_quaternion()
                    rotation = Euler(channels.get(name,(0,0,0))).to_quaternion()
                    pose.rotation_euler = (rest.inverted() @ rotation @ rest).to_euler()
                    if name=='pelvis':
                        pose.location = rest.inverted() @ Vector((0,0,height))
                elif stride:
                    if name.startswith('thigh'): pose.rotation_euler.x=side*wave*stride
                    if name.startswith('shin'): pose.rotation_euler.x=max(0,-side*wave)*stride*1.32
                    if name.startswith('upper_arm'): pose.rotation_euler.x=-side*wave*stride*.74
                    if name.startswith('forearm'): pose.rotation_euler.x=-stride*.55
                    if name=='spine': pose.rotation_euler.x=-stride*.16
                    if name=='pelvis': pose.location.y=.022*(1-math.cos(phase*2))*stride
                elif clip in ('CROUCH','REST','RECOVER'):
                    flex=(.62 if clip!='REST' else .82)*profile*.5
                    if name.startswith('thigh'): pose.rotation_euler.x=-flex
                    if name.startswith('shin'): pose.rotation_euler.x=1.5*flex
                    if name.startswith('foot'): pose.rotation_euler.x=-.5*flex
                    if name=='pelvis': pose.location.y=-flex*.32
                    if name=='spine': pose.rotation_euler.x=flex*.55
                else:
                    if name=='spine': pose.rotation_euler.x=.024*wave
                    if name=='head':
                        if clip in ('LOOK_AROUND','OBSERVE'):
                            rest = pose.bone.matrix_local.to_quaternion()
                            rotation = Euler((.25*math.sin(phase*2+.35),0,wave*.57)).to_quaternion()
                            pose.rotation_euler = (rest.inverted() @ rotation @ rest).to_euler()
                        else:
                            pose.rotation_euler.y=wave*.19
                    if clip=='OBSERVE' and name=='forearm.R': pose.rotation_euler.x=-profile*.38
                pose.keyframe_insert('rotation_euler',frame=frame,group=name)
                pose.keyframe_insert('location',frame=frame,group=name)
        rig.animation_data.action=None
        track=rig.animation_data.nla_tracks.new()
        track.name=clip
        track.strips.new(clip,0,action)
        track.mute=True
    for track in rig.animation_data.nla_tracks:
        track.mute=False
    return rig


# Vessels (M2). Hull frame of src/transport/catalog.ts: x to starboard, y up
# from the empty waterline, z toward the bow. Blender is Z-up and exports
# Y-up (Blender (x, y, z) -> glTF (x, z, -y)); GLBs face +Z and the renderer
# turns them by pi about Y, so hull (x, y, z) -> glTF (-x, y, z) -> Blender
# (-x, -z, y).
def H(x, y, z):
    return (-x, -z, y)

VESSELS = {
    # length, beam, empty draft, sheer (gunwale height above the waterline)
    'raft': (3.0, 1.6, .10, .18),
    'boat': (5.0, 1.8, .25, .50),
    'sailboat': (9.0, 2.8, .70, .95),
}


def box(mesh, centre, size, mat, rot=0.0):
    """An axis box in the hull frame (centre, size = (x, y, z)), yawed by rot about y."""
    cx, cy, cz = centre
    sx, sy, sz = (n / 2 for n in size)
    c, s = math.cos(rot), math.sin(rot)
    corners = []
    for dx, dy, dz in [(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)]:
        x, z = dx*sx, dz*sz
        corners.append(H(cx + c*x + s*z, cy + dy*sy, cz - s*x + c*z))
    # Four own vertices per face with a full UV square (valid tangents for
    # the normal map). H() is a reflection (det -1): hull-frame windings are
    # reversed so the Blender normals point outward.
    for f in [(0,3,2,1),(4,5,6,7),(0,1,5,4),(2,3,7,6),(1,2,6,5),(3,0,4,7)]:
        ids = [mesh.vertex(corners[i], uv) for i, uv in zip(f, ((0,0),(1,0),(1,1),(0,1)))]
        mesh.face(tuple(reversed(ids)), mat, False)


def rope(mesh, rng, a, b, radius=.012):
    mesh.tube([H(*a), H(*b)], [radius, radius], 4, 'Rope', rng, 0)


def hull(mesh, length, beam, draft, sheer, sections, around, transom=.55, deck=None):
    """A lofted round-bilge plank hull, open at the top, with a gunwale rim."""
    rows_out, rows_in = [], []
    for i in range(sections + 1):
        s = i / sections                       # 0 stern .. 1 bow
        z = -length/2 + s*length
        half = beam/2 * max(.03, (math.sin(math.pi*(.5*transom + (1-.5*transom)*s)) ** .75)) if s < 1 else beam/2*.03
        depth = draft * (.55 + .45*math.sin(math.pi*min(1, .15 + .85*s)))
        top = sheer * (1 + .35*s*s)
        out, inn = [], []
        for j in range(-around, around + 1):
            t = abs(j) / around * math.pi/2
            side = 1 if j >= 0 else -1
            x = side * half * math.sin(t) ** .55
            y = -depth + (depth + top) * (1 - math.cos(t)) ** 1.1
            out.append(mesh.vertex(H(x, y, z), ((j+around)/(2*around), s)))
            inn.append(mesh.vertex(H(x*.94, y + .035, z - .02*(2*s-1)), ((j+around)/(2*around), s)))
        rows_out.append(out)
        rows_in.append(inn)
    # Windings are reversed for the reflection in H() (outer shell faces
    # out, inner shell faces into the boat).
    for rows, flip in ((rows_out, True), (rows_in, False)):
        for a, b in zip(rows, rows[1:]):
            for j in range(len(a) - 1):
                q = (a[j], a[j+1], b[j+1], b[j])
                mesh.face(tuple(reversed(q)) if flip else q, 'Planks')
    # Gunwale rims, the transom and the stem.
    for i in range(sections):
        for k in (0, -1):
            q = (rows_out[i][k], rows_out[i+1][k], rows_in[i+1][k], rows_in[i][k])
            mesh.face(tuple(reversed(q)) if k == 0 else q, 'Wood')
    stern_o, stern_i = rows_out[0], rows_in[0]
    for j in range(len(stern_o) - 1):
        mesh.face((stern_i[j+1], stern_i[j], stern_o[j], stern_o[j+1]), 'Wood')
    # A solid transom panel (both windings: seen from astern and from aboard).
    mesh.face(tuple(stern_o), 'Planks', False)
    mesh.face(tuple(reversed(stern_o)), 'Planks', False)
    bow_o, bow_i = rows_out[-1], rows_in[-1]
    for j in range(len(bow_o) - 1):
        mesh.face((bow_i[j], bow_i[j+1], bow_o[j+1], bow_o[j]), 'Wood')
    if deck is not None:
        # A flat deck (sole) at height `deck` between 8 % and 92 % of the length.
        for i in range(sections):
            s0, s1 = i/sections, (i+1)/sections
            if s0 < .08 or s1 > .92:
                continue
            def w(s):
                return beam/2*.9*max(.05, math.sin(math.pi*(.5*transom + (1-.5*transom)*s)) ** .75)
            z0, z1 = -length/2 + s0*length, -length/2 + s1*length
            a = [mesh.vertex(H(x, deck, z), (u, v)) for x, z, u, v in
                 ((-w(s0), z0, 0, s0), (w(s0), z0, 1, s0), (w(s1), z1, 1, s1), (-w(s1), z1, 0, s1))]
            mesh.face((a[0], a[1], a[2], a[3]), 'Wood', False)


def vessel(mesh, rng, sides, detail, kind):
    L, B, draft, sheer = VESSELS[kind]
    sections = max(6, detail)
    around = max(2, sides // 2)
    if kind == 'raft':
        logs = 7
        r = B / logs / 2
        for i in range(logs):
            x = -B/2 + r + i*2*r
            l = L * (1 - .04*rng.random())
            off = .05*(rng.random()-.5)
            mesh.tube([H(x, -draft + r, -l/2 + off), H(x + .01, -draft + r*1.02, off), H(x, -draft + r, l/2 + off)],
                      [r*.96, r, r*.94], sides, 'Bark', rng, .12)
            mesh.tube([H(x, -draft + r, l/2 + off), H(x, -draft + r, l/2 + off + .01)], [r*.8, r*.78], sides, 'Wood', rng, .03)
        top = -draft + 2*r
        for z in (-1.05, 0.0, 1.05):
            mesh.tube([H(-B/2 - .03, top + .04, z), H(B/2 + .03, top + .04, z)], [.05, .05], max(5, sides//2), 'Wood', rng, .06)
            for i in range(0, logs, 2):
                x = -B/2 + r + i*2*r
                mesh.tube([H(x, top + .07, z - .06), H(x, top - r*1.6, z - .06), H(x, top - r*1.6, z + .06), H(x, top + .07, z + .06)],
                          [.012]*4, 4, 'Rope', rng, 0)
        mesh.tube([H(.55, top + .1, -1.4), H(.5, top + .1, 1.4)], [.025, .022], max(5, sides//2), 'Wood', rng, .03)
        return
    deck = .2 if kind == 'boat' else .6
    hull(mesh, L, B, draft, sheer, sections, around, .55 if kind == 'boat' else .45, deck)
    if kind == 'boat':
        # Thwarts (seats), a keelson, oars on their rowlocks.
        for z in (-1.55, -.55, .65):
            box(mesh, (0, .25, z), (B*.86, .04, .22), 'Wood')
        box(mesh, (0, deck + .02, 0), (.12, .05, L*.8), 'Wood')
        for side in (1, -1):
            x = side * B*.47
            mesh.tube([H(x, sheer + .05, -1.0), H(x + side*1.6, -.05, -1.25)], [.025, .02], max(5, sides//2), 'Wood', rng, .02)
            box(mesh, (x + side*1.55, -.02, -1.24), (.04, .14, .3), 'Wood', side*.12)
        return
    # Sailboat: keel fin, rudder, mast, boom, sail, stays and a bow cleat.
    box(mesh, (0, -draft - .35, .2), (.16, .7, L*.42), 'Planks')
    box(mesh, (0, -.15, -L/2 - .06), (.06, 1.0, .5), 'Wood')
    mesh.tube([H(0, .5, -L/2 + .05), H(0, 1.2, -L/2 - .2), H(0, 1.25, -L/2 + .9)], [.03, .03, .025], max(5, sides//2), 'Wood', rng, .02)
    mast_z, mast_h = .9, 7.2
    mesh.tube([H(0, deck, mast_z), H(0, deck + mast_h*.5, mast_z), H(0, deck + mast_h, mast_z)], [.09, .075, .05], sides, 'Wood', rng, .03)
    boom_y = deck + 1.35
    mesh.tube([H(0, boom_y, mast_z), H(0, boom_y, mast_z - 3.6)], [.055, .045], max(5, sides//2), 'Wood', rng, .03)
    rows, cols = max(3, detail // 5), max(3, detail // 6)
    grid = []
    for i in range(rows + 1):
        u = i / rows                              # 0 foot .. 1 head
        row = []
        for j in range(cols + 1):
            v = j / cols                          # 0 luff .. 1 leech
            span = (1 - u) * 3.5
            y = boom_y + .05 + u * (mast_h - 1.6) + v * (1 - u) * .1
            z = mast_z - .08 - v * span
            belly = .28 * math.sin(math.pi * v) * math.sin(math.pi * min(1, u*1.15 + .05)) * (1 - u*.6)
            row.append(mesh.vertex(H(belly, y, z), (v, u)))
        grid.append(row)
    for a, b in zip(grid, grid[1:]):
        for j in range(cols):
            mesh.face((a[j], a[j+1], b[j+1], b[j]), 'Canvas')
            mesh.face((b[j], b[j+1], a[j+1], a[j]), 'Canvas')
    top = deck + mast_h - .05
    rope(mesh, rng, (0, top, mast_z), (0, sheer*1.3, L/2 - .1), .014)
    for side in (1, -1):
        rope(mesh, rng, (0, top - .4, mast_z), (side*B*.46, sheer, mast_z - .3), .012)
    rope(mesh, rng, (0, boom_y, mast_z - 3.5), (0, sheer + .1, -L/2 + .4), .012)
    box(mesh, (0, sheer*1.3, L/2 - .45), (.08, .08, .25), 'Wood')


def vessel_points(kind):
    """Hull-frame points of src/transport/catalog.ts in glTF coordinates
    ((x, y, z) -> (-x, y, z)); the GLB origin is the empty waterline."""
    path = Path(__file__).resolve().parents[2] / 'src' / 'transport' / 'catalog.ts'
    text = path.read_text()
    key = {'raft': 'RAFT', 'boat': 'BOAT', 'sailboat': 'SAILBOAT'}[kind]
    block = text[text.index('    ' + key + ': {'):]
    block = block[:block.index('\n    },')]
    import re
    out = {'type': key, 'origin': 'waterline'}
    for name in ('boarding', 'seats', 'pens', 'cargoSlots'):
        start = block.index(name + ': [') + len(name) + 2
        depth, end = 0, start
        for end in range(start, len(block)):
            depth += {'[': 1, ']': -1}.get(block[end], 0)
            if depth == 0:
                break
        part = block[start:end + 1]
        nums = [[float(a) for a in m] for m in re.findall(r'\[(-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\]', part)]
        out[name] = [[round(-x, 4) + 0.0, round(y, 4) + 0.0, round(z, 4) + 0.0] for x, y, z in nums]
    return out


def cargo(mesh, rng, sides, detail, kind):
    if kind == 'crate':
        w, h = .6, .42
        slats = 3 if detail >= 30 else 2 if detail >= 15 else 1
        for y in [h*(i + .5)/slats for i in range(slats)]:
            for side in (1, -1):
                box(mesh, (side*w/2, y, 0), (.025, h*.78/slats, w), 'Wood')
                box(mesh, (0, y, side*w/2), (w, h*.78/slats, .025), 'Wood')
        box(mesh, (0, .012, 0), (w, .025, w), 'Planks')
        for sx in (1, -1):
            for sz in (1, -1):
                box(mesh, (sx*(w/2-.02), h/2, sz*(w/2-.02)), (.05, h, .05), 'Planks')
        return {'shape':'bounds','padding':.01}
    if kind == 'sack':
        n = max(4, detail // 4)
        pts = [(0, .02 + .5*i/n, 0) for i in range(n + 1)]
        radii = [.2*(.55 + .45*math.sin(math.pi*min(1, .1 + .9*i/n))) for i in range(n + 1)]
        radii[-1] = .06
        mesh.tube([H(*p) for p in pts], radii, sides, 'Canvas', rng, .1)
        mesh.tube([H(0, .5, 0), H(0, .58, 0)], [.05, .035], max(4, sides//2), 'Rope', rng, .05)
        return {'shape':'bounds','padding':.01}
    # basket: woven open cylinder with a rim and two handles
    n = max(3, detail // 6)
    for i in range(n + 1):
        y = .02 + .3*i/n
        r = .2 + .04*i/n
        mesh.tube([H(r*math.cos(a), y, r*math.sin(a)) for a in [k*math.tau/sides for k in range(sides + 1)]], [.012]*(sides + 1), 4, 'DryGrass', rng, .1)
    for k in range(sides):
        a = k*math.tau/sides
        mesh.tube([H(.2*math.cos(a), .02, .2*math.sin(a)), H(.24*math.cos(a), .33, .24*math.sin(a))], [.01, .01], 4, 'DryGrass', rng, .05)
    mesh.tube([H(0, .02, -.2), H(0, .02, .2)], [.012, .012], 4, 'DryGrass', rng, .05)
    for side in (1, -1):
        mesh.tube([H(side*.24, .3, -.06), H(side*.3, .42, 0), H(side*.24, .3, .06)], [.012]*3, 4, 'Rope', rng, .05)
    return {'shape':'bounds','padding':.01}


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--seed',type=int,default=73021)
    parser.add_argument('--out',type=Path,default=Path('public/assets/origins'))
    # Regenerate only these ids and merge them into the existing catalog
    # (other GLBs and entries are left byte for byte).
    parser.add_argument('--only',default='')
    options=parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    out=options.out.resolve()
    out.mkdir(parents=True,exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps=30
    mats=materials()
    entries=[]
    reach_rig = humanoid(Mesh(),random.Random(0),5)
    catalog=[
        ('pine-01','tree','pine',1),('pine-02','tree','pine',2),('oak-01','tree','oak',1),('oak-02','tree','oak',2),
        ('stone-01','rock','stone',1),('boulder-01','rock','boulder',1),('talus-01','rock','talus',1),('cliff-01','rock','cliff',1),
        ('grass-01','vegetation','grass',1),('grass-02','vegetation','grass',2),('shrub-01','vegetation','shrub',1),
        ('broadleaf-01','vegetation','broadleaf',1),('berry-01','vegetation','berry',1),('log-01','wood','log',1),
        ('branch-01','wood','branch',1),('humanoid-01','character','humanoid',1),
        # Alpine vegetation (M1), appended so earlier seeds are unchanged.
        ('flower-01','vegetation','flower',1),('flower-02','vegetation','flower',2),
        ('alpine-shrub-01','vegetation','alpine-shrub',1),('cushion-01','vegetation','cushion',1),
        ('tussock-01','vegetation','tussock',1),
        # Vessels and cargo containers (M2), appended so earlier seeds are unchanged.
        ('raft-01','vessel','raft',1),('boat-01','vessel','boat',1),('sailboat-01','vessel','sailboat',1),
        ('crate-01','cargo','crate',1),('sack-01','cargo','sack',1),('basket-01','cargo','basket',1)]
    only=[x for x in options.only.split(',') if x]
    for index,(asset,category,kind,variant) in enumerate(catalog):
        if only and asset not in only:
            continue
        entry={'id':asset,'category':category,'version':1,'lod':{},'animations': CLIPS if kind=='humanoid' else [],
               'source':'scripts/assets/generate.py','license':'CC0-1.0','seed':options.seed+index*67}
        for level,(sides,detail) in LEVELS.items():
            bpy.ops.object.select_all(action='SELECT')
            bpy.ops.object.delete(use_global=False)
            for container in (bpy.data.actions,bpy.data.armatures,bpy.data.meshes):
                for item in list(container):
                    if item.users==0: container.remove(item)
            rng=random.Random(entry['seed'])
            mesh=Mesh()
            if kind=='humanoid':
                bones=humanoid(mesh,rng,sides)
                collision={'shape':'capsule','from':[0,.275,0],'to':[0,1.51,0],'radius':.275}
                interaction={'candidate':False,'anchors':[]}
            elif category=='vessel':
                vessel(mesh,rng,sides,detail,kind)
                collision={'shape':'bounds','padding':.02}
                interaction={'candidate':False,'anchors':[]}
            elif category=='cargo':
                collision=cargo(mesh,rng,sides,detail,kind)
                interaction={'candidate':False,'graspable':True,'anchors':[]}
            else:
                collision,interaction=nature(mesh,rng,sides,detail,kind,variant)
            obj,names=mesh.build(asset,mats)
            if kind=='humanoid':
                skin(obj,mesh,bones)
            path=f'{asset}.{level}.glb'
            bpy.ops.export_scene.gltf(filepath=str(out/path),export_format='GLB',export_animations=kind=='humanoid',
                                      export_animation_mode='NLA_TRACKS',export_yup=True,export_normals=True,export_tangents=True,
                                      export_apply=False,export_all_influences=False)
            dims=[obj.dimensions.x,obj.dimensions.z,obj.dimensions.y]
            mesh_data=obj.data
            mesh_data.calc_loop_triangles()
            entry['lod'][level]={'file':path,'triangles':len(mesh_data.loop_triangles),'bytes':(out/path).stat().st_size,
                                 'dimensions':[round(n,5) for n in dims]}
            if level=='high':
                interaction=candidates(asset,obj.data,interaction,reach_rig)
                entry.update(dimensions=entry['lod'][level]['dimensions'],materials=names,collision=collision,interaction=interaction)
                if category=='vessel':
                    entry['vessel']=vessel_points(kind)
        entries.append(entry)
    if only:
        old=json.loads((out/'catalog.json').read_text())
        kept=[a for a in old['assets'] if a['id'] not in only]
        old['assets']=kept+entries
        (out/'catalog.json').write_text(json.dumps(old,indent=2)+'\n')
        return
    (out/'catalog.json').write_text(json.dumps({'version':1,'units':'m','up':'Y','assets':entries},indent=2)+'\n')

if __name__=='__main__':
    main()
