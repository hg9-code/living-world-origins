# Cohort history

The most recent 24 samples, taken every 60 ticks, retain tick, alive, births, removals, maximum living grazer generation, Shannon index and mean grazer thermal value (−1 if absent). A recruit starts at generation parent + 1 and receives fresh physiology and empty memory. Only immediate parent IDs survive with the child.

Results from `npm run eval:ecology` after 1,440 committed simulation steps per seed follow. Crossings count all actors.

|Seed|Births|Removals|Alive|Grazers|Crossings|Max generation|Shannon|
|---|---:|---:|---:|---:|---:|---:|---:|
|73|33|23|15|12|1|8|0.500|
|74|27|18|14|11|0|6|0.520|
|75|41|28|18|15|1|8|0.451|

Three runs cover less than a full four-season year. Fixed caps and the initial pair strongly influence results. Measure longer runs with larger founder cohorts before evaluating persistence or adaptation.
