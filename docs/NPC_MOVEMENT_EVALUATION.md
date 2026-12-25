# H1R.4 movement evaluation

Frozen scripted movement, Forage-2, pinned Q1, H1R.3 and H1R.4 are compared on identical natural11 seeds, start poses, budgets and physics. Test seeds are distinct from training and gate-validation seeds. The scripted control uses the same short-range clearance sensing and the same relative left/right instruction. The current attempted stage is evaluated alongside any passed stages, with later stages remaining gated. A committed movement tick requires authorized displacement. Rejected interactions and terrain blocks are counted separately in the traces.
