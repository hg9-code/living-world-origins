# Herbivores and finite resources

Hares and deer use scripted sensory reflexes in src/social/wildlife.ts.
They favor the more pressing of thirst and hunger, orient toward matching
visible hues and use apparent size to attempt eating or drinking. Sound
can guide a thirsty animal. They turn when blocked, rest at low energy
and scan in different directions. The visual preferences are scripted
animal behavior. Humanoid learners do not receive those preferences.

The simulator processes animals in the same batch as humanoids. They use
the same physiology, collision and consumption rules. There is no predation,
hunting, attack action or animal-derived humanoid food. Only plant material
classified as flora may provide nutrition. Only inanimate water hydrates.

Field generation samples up to 36 candidate patches, omitting overlaps.
Ambient temperature varies by seed from 16 to under 28 °C. Plants and pools
start with two units. Use removes one unit. A plant portion lowers hunger by
up to 0.72 and water lowers thirst by up to 0.75. Empty patches disappear
from the sensory projection. A depleted field patch regains one unit every
12–23 decisions depending on its seeded interval, up to capacity. The
schedule runs even if everyone waits. Rock patches remain inert. The
controlled lesson uses a single portion and a 60-round replenishment delay.

Waiting, retreating and yielding leave access available. A contested patch
has more eligible attempts than remaining portions. A shared use means at
least two eligible users obtained portions during one round. A counted
yield means one nearby body yielded while another obtained a portion.
None of these counters establish altruism. There is no inventory, transfer
of stored food, negotiated ownership, animal learning or seasonal ecology.
