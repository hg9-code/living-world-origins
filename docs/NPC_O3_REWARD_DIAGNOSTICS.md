# O3 reward diagnostics

The frozen replay sums the original novelty, step cost, effort, blocked, repeat, reversal, revisit, projected goal motion and single arrival credit. The replay analyzer reconciles every row before reporting its reward totals. Seed 11 O3-D moved away on 35 ticks and received more than eight novelty points despite ending farther from the goal. The paired C/D duplicate geometry generated positive projection rewards yet ended well beyond its best approach. Temporary retreats alone are not a loop. The analyzer reports them separately from local revisits and consecutive blocked actions.

The reward ablation scales novelty down during blind movement, softens negative local projection and credits a small recovery following a rejected step. Recovery remains smaller than the collision penalty. The reward uses local observations and action outcomes. Host distance, waypoint geometry and offline success never enter TD updates.
