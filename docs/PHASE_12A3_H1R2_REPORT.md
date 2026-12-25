# Phase 12A.3-H1R.2 verification

H1R.2 starts from main commit `c580a94`, which includes verified natural11 support. It keeps browser authority and checkpoint persistence, adds local water interaction diagnostics and uses the renderer's existing FPS measurement.

[Water pipeline and reproduction](WATER_DISCOVERY_DIAGNOSTICS.md) · [Browser performance](BROWSER_PERFORMANCE_H1R2.md) · [Physical LAN/WLAN matrix](LAN_WLAN_PHYSICAL_VALIDATION.md)

The published Pages route remains attached to main. This feature branch has its own production build. When physical devices are available, verify each LAN matrix row separately with the same application revision on all voters.

## Validation

- The response for public `?p2p`, its JavaScript entry point, the model and the asset catalog was HTTP 200. The [published deployment](https://github.com/hg9-code/living-world-origins/actions/runs/51693157638) remains the H1R main revision. The H1R.2 production preview rebuilt and loaded its own Pages base path.
- [H1R.2 initial CI](https://github.com/hg9-code/living-world-origins/actions/runs/51694348354) passed typecheck, assets, build, 356 Node 22 tests, Dedicated Host and 19/19 browser P2P cases. The browser job measured transfers of 1.38 s and 1.69 s and failover of 2.88 s. No duplicate primary per term or committed fork was observed over 380 audited sequences.
- A follow-up CI run timed out waiting for a restarted browser replica to catch up. The clean [runtime-fix rerun](https://github.com/hg9-code/living-world-origins/actions/runs/51695095136) passed all four jobs. The baseline H1R main suite also exhibited replica restart and reload timeouts. These results establish controlled coverage with intermittent restart failures, not physical network reliability.
- The first local concurrent water regression run hit its test deadline. The rerun with the bounded bank fixture and the humanoid facing away from the water passed. It verified that thirst decreased after an accepted natural drink and reserve water was unchanged.

## Acceptance status

| Area | Status | Evidence |
| --- | --- | --- |
| Local water sensing and validation | PASS | Accepted world-resource drinks at both starting banks and after a W6 departure and return. The latest regression verifies an explicit world source, thirst reduction and zero reserve water use. |
| Distant and blocked approaches | PARTIAL | The pilot completed 88 eligible episodes. Several cases timed out before the actor reached the bank, and some fixture conditions were blocked. The refreshed model was kept out of deployment. |
| Hosted and controlled browser P2P | PASS in controlled runs | Initial and runtime-fix jobs passed all 19 scenarios. Intermittent restart timeouts on other runs remain recorded. |
| Physical Ethernet/Wi-Fi | NOT TESTED | No physical peer computers were available. |
| Browser and terrain performance | PARTIAL | The idle headless diagnostic animation requests fell from 142 to zero in a four-second window. Software rendering remained CPU-limited. Worker queue and convergence data do not establish a universally faster mode. |
| Production build and Pages | PASS | The H1R.2 Pages-base package, P2P tests and assets passed locally. Public Pages still serves the merged main build. |

[Water traces and comparative results](WATER_DISCOVERY_DIAGNOSTICS.md#results) · [Browser measurements](BROWSER_PERFORMANCE_H1R2.md)
