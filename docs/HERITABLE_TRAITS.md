# Genotype v1

|ID|Domain|Inheritance and variation|Effect|
|---|---|---|---|
|thermal|Finite number in [0,1]|Single parent plus bounded jitter|Preferred temperature 8 + 20 × thermal °C for grazer recruitment|
|stride|Finite number in [0,1]|Single parent plus bounded jitter|Movement efficiency 0.8 + 0.4 × stride divides energy expenditure|

Each founder gets independent seed and ID indexed draws. Humanoid stride affects locomotion. Humanoid thermal has no selection effect because the reproductive experiment only covers grazers. Parent ID and generation are lineage metadata. [Trait mutation](GENETIC_VARIATION.md) never reads learned values.
