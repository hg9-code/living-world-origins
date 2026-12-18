"""Local joint choreography. Pelvis offsets are pose height in metres."""
import math

FRAMES = {
    'CRAWL': 60, 'STEP_OVER': 54, 'JUMP_PREPARE': 32, 'JUMP_TAKEOFF': 16,
    'JUMP_AIRBORNE': 30, 'JUMP_LANDING': 26, 'RUNNING_JUMP_APPROACH': 42,
    'CLIMB_TREE': 74, 'CLIMB_ROCK': 66, 'CLIMB_CLIFF': 90,
    'HANG': 60, 'PULL_UP': 58, 'DESCEND': 86,
}

# height, forward torso lean, left/right hip and knee flexion,
# left/right shoulder reach, elbow flexion and head pitch.
READY = (0, 0, 0, 0, 0, 0, .1, .1, .18, .18, 0)
COMPRESS = (-.27,.39,.69,1.14,.69,1.14,-.43,-.43,.44,.44,-.13)
PUSH = (-.08,.14,.26,.48,.26,.48,.53,.53,.83,.83,.09)
EXTEND = (.065,-.11,-.10,.10,-.10,.10,1.92,1.92,.26,.26,.13)
FLIGHT = (.09,.18,.69,.97,.4,.70,1.48,1.22,.69,.89,.02)
BRACE = (0,.23,.32,.49,.32,.49,1.04,1.04,.49,.49,-.18)
HANG = (-.03,-.08,.11,.21,.17,.29,2.77,2.81,.20,.14,.10)
LEDGE = (.08,.35,.21,.34,.44,.49,2.15,2.13,1.42,1.51,.19)
MANTLE = (.02,.91,1.48,1.67,.75,1.28,1.08,1.12,1.59,1.44,.05)
CLIPS = {
    'STEP_OVER': [READY,(-.08,.18,.27,.39,.05,.22,.47,-.15,.42,.53,-.23),
        (-.07,.21,1.31,1.63,.02,.28,.22,.75,.66,.55,-.16),
        (-.06,.27,.79,.43,.65,1.28,.6,.35,.71,.62,-.09), READY],
    'JUMP_PREPARE': [READY,(0,.07,.07,.12,.07,.12,.23,.33,.32,.37,-.31),
        (-.09,.24,.31,.52,.31,.52,.05,.05,.37,.37,-.05),COMPRESS],
    'JUMP_TAKEOFF': [COMPRESS,PUSH,EXTEND],
    'JUMP_AIRBORNE': [EXTEND,FLIGHT,(.055,.27,.66,1.09,.62,1.02,1.24,1.17,.82,.77,-.08),BRACE],
    'JUMP_LANDING': [BRACE,(-.23,.57,.72,1.29,.71,1.27,.92,.82,.65,.71,-.11),PUSH,READY],
    'RUNNING_JUMP_APPROACH': [READY,(-.04,.24,.88,1.28,-.35,.20,-.41,.84,.82,1.10,.08),
        (.024,.15,.09,.19,.59,.96,.78,-.31,1.12,.84,.04),
        (-.09,.32,.46,.74,.57,.88,.18,-.21,.78,.64,-.03),COMPRESS],
    'HANG':[HANG,(-.065,-.09,.14,.24,.2,.26,2.75,2.83,.24,.19,.22),HANG,
        (-.058,-.05,.17,.27,.09,.32,2.82,2.76,.18,.23,-.09),HANG],
    'PULL_UP':[HANG,LEDGE,MANTLE,(-.21,.69,1.38,1.65,1.13,1.36,.74,.85,.66,.74,-.08),
        (-.12,.36,.63,.94,.63,.98,.46,.37,.46,.48,-.10),READY],
}
for name, reach, knee, tilt in [
    ('CLIMB_TREE',2.45,1.21,.15),
    ('CLIMB_ROCK',2.27,1.52,.42),
    ('CLIMB_CLIFF',2.65,.99,.09),
    ('DESCEND',2.38,1.14,.23),
]:
    a=(-.20,tilt,.58,knee,.40,.75,reach-.46,reach,.89,.38,.16)
    b=(-.14,tilt,.46,.79,.75,knee,reach,reach-.55,.37,.96,.16)
    c=(-.13,tilt,.67,1.04,.54,.92,reach-.15,reach-.28,.65,.76,.10)
    path=[a,c,b,c,a]
    CLIPS[name] = path if name!='DESCEND' else [b,(-.26,tilt,.53,knee,.25,.52,
        reach-.62,reach,.92,.34,-.32),a,(-.27,tilt,.22,.59,.63,knee,
        reach,reach-.62,.31,.96,-.29),b]

CLIPS['CRAWL'] = [
    (-.52,1.19,1.23,1.71,.66,1.36,.34,.91,.53,1.22,.29),
    (-.54,1.26,.93,1.58,.86,1.64,.52,.61,.88,.94,.33),
    (-.52,1.19,.66,1.36,1.23,1.71,.91,.34,1.22,.53,.29),
    (-.54,1.26,.86,1.64,.93,1.58,.61,.52,.94,.88,.33),
    (-.52,1.19,1.23,1.71,.66,1.36,.34,.91,.53,1.22,.29),
]


def pose_channels(clip, key):
    h, lean, lh, lk, rh, rk, la, le, ra, re, pitch = CLIPS[clip][key]
    motion = {'spine':(lean,0,0), 'head':(pitch,0,0)}
    spread = {'CLIMB_TREE':.21,'CLIMB_ROCK':.34,'CLIMB_CLIFF':.44,'DESCEND':.27}.get(clip,.10)
    for side, sign, hip, knee, arm, elbow in [('L',-1,lh,lk,la,le),('R',1,rh,rk,ra,re)]:
        motion['thigh.'+side]=(-hip, -spread*sign*.35, 0)
        motion['shin.'+side]=(knee,0,0)
        motion['foot.'+side]=(-.36*knee,0,0)
        motion['upper_arm.'+side]=(-arm,-spread*sign,0)
        motion['forearm.'+side]=(-elbow,0,0)
        motion['hand.'+side]=(elbow*.19,0,0)
    return h,motion
