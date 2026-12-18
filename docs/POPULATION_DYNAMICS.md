# Population accounting

Each world starts with three humanoids and two grazers. Living census excludes zero health. Humanoid records persist even on death. Only grazers reproduce and retire. The count of stored actors equals five plus recruits minus removed grazers. Migration changes regional counts and preserves global identity.

[Turnover](../src/biosphere/population.ts) removes grazers at zero health or age 480. Every 60 ticks one adult per eligible habitat can contribute a recruit. Eligibility requires age ≥50, health >0.3 and at least one successful intake. One plant unit funds each birth. Recruitment stops at estimated capacity, seven local records or twenty total records. These last two are engineering limits. A transfer can exceed seven local actors.

Stock starts at three per patch except one plant unit each on S and W. Each tick adds scheduled renewal up to three, then subtracts accepted intakes and recruitment. The modified habitat rotates first access and suppresses consumption below 0.25 need. No humanoid hunts or eats animal products. See [renewal intervals](ECOSYSTEM.md).
