# H1R.5 turn diagnostics

Reproduce the failed H1R.4 engineering case with the frozen corridor policy.

```sh
npm run diagnose:npc-turning -- runs/h1r5-replay
```

The trace records the local table key and whether it exists, action values, decoded action, accepted body-relative turn, committed distance, heading error, historical and current rewards, and the termination flags. It uses seed 11, the alternate founder, the original gentle slope, a right turn instruction and an eight-tick cap. The root-cause replay leaves the H1R.4 checkpoint untouched.

The motor accepts the existing five bounded actions. One turn is ±45° and has no translation. The subsequent walk transports the local tangent together with the radial normal by 0.1 m along a great circle when both authorities accept it. The regression verifies left and right signed yaw, two sequential turns, post-turn displacement, normal alignment, collision and shoreline rejection, and exact checkpoint replay. Phase H1R.5 changes the experimental observations and credit assignment. The authoritative heading and movement implementation is reused.
