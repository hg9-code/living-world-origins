# Planet coordinates

North is +Y. Zero latitude and longitude point toward +X. East at that point is +Z. For latitude b, longitude l in radians and altitude h, the point is (R+h) times (cos b cos l, sin b, cos b sin l). The external API takes degrees. Inversion uses atan2 with horizontal length for latitude and atan2(z,x) for longitude wrapped into [-180,180). Longitude at the poles is conventionally zero. Movement never uses that arbitrary choice.

The normalized position n defines radial up. Gravity points along -n. Project the heading into the tangent plane and normalize to f. Moving distance d uses angle a = d/R. The new normal is n cos a + f sin a and transported heading is f cos a - n sin a. Renormalization limits numerical drift. Distance uses R times atan2 of cross-product length and dot product of unit directions. These computations use JS doubles. Three.js uses a quaternion basis with local +Y up and -Z forward, avoiding longitude-dependent Euler rotations.
