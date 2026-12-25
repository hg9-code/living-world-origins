# LAN/WLAN physical validation

Physical Ethernet, Wi-Fi and mixed Ethernet/Wi-Fi tests are **NOT TESTED** in this cloud environment. Same-runner browser tests exercise the protocol with independent profiles and storage.

Use the [trusted LAN HTTPS relay setup](LAN_WLAN_P2P_TESTS.md). On each computer, open the same application revision, grant the browser local network access where prompted and use a relay certificate trusted by that device with a SAN matching the relay hostname or IP. Keep peer discovery on the test network and leave the ICE server list empty. GitHub Pages supplies the application. The relay serves pairing only.

| Pair | Verification |
| --- | --- |
| Ethernet/Ethernet | NOT TESTED |
| Wi-Fi/Wi-Fi | NOT TESTED |
| Ethernet/Wi-Fi on the same network | NOT TESTED |

On each pair, create natural11, join by invite, and compare checkpoint tick, hash and authority epoch. Compare the NPC and wildlife frame and transfer authority in both directions. With two voters, losing one must pause commits. Add a third voter to test automatic failover and former-host reconnection. Record the selected ICE route and DataChannel state and check for conflicting committed authorities. [Existing browser protocol checks](../scripts/check-p2p.py)
