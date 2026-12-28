# Headless Double DQN

The CPU-only model uses 26 local features, one configurable ReLU layer and five existing motor actions. Online argmax picks the action whose value is read from the target network. Optimization uses Huber loss, clipped minibatch gradients, SGD with momentum and a hard target copy every 64 updates. The 384-slot deterministic ring stores episode and policy identifiers, encoded local features and beliefs, action, reward, next features and done. Minibatches contain 16 samples. Replay retains historical beliefs as observed.

The shared reward includes local cue projection, movement and recent outcomes. Accepted near-goal STOP earns credit once. Off-goal idling has a cost when energy is sufficient. Low-energy rest and near-goal stopping are exempt. Existing authoritative physics validates every action.

Run npm run train:npc-hmm-ddqn -- runs/h1r10 16 4 40 24, then rerun with budget 48 to resume. Run npm run eval:npc-hmm-ddqn -- runs/h1r10 48 4 40 24 for frozen evaluation. Arguments specify directory, total episode budget, checkpoint interval, tick budget and hidden width. The checksummed envelope carries model schema, online/target weights, momentum, replay, HMM, seeds, gates, history and evaluation. Resume starts at the last saved episode boundary.
