---
title: MSE = Bias^2 + Variance
date: 2026-12-21
category: Statistics
summary: Expanding the squared error around the mean of an estimator shows why the cross term vanishes.
---

$$
\begin{aligned}
\operatorname{MSE}(\hat{\theta})
&= \mathbb{E}\bigl[(\hat{\theta} - \theta)^2\bigr] \\
&= \mathbb{E}\Bigl[\bigl((\hat{\theta} - \mathbb{E}[\hat{\theta}]) + (\mathbb{E}[\hat{\theta}] - \theta)\bigr)^2\Bigr] \\
&= \mathbb{E}\bigl[(\hat{\theta} - \mathbb{E}[\hat{\theta}])^2\bigr]
   + 2\bigl(\mathbb{E}[\hat{\theta}] - \theta\bigr)\underbrace{\mathbb{E}\bigl[\hat{\theta} - \mathbb{E}[\hat{\theta}]\bigr]}_{=\,0}
   + \bigl(\mathbb{E}[\hat{\theta}] - \theta\bigr)^2 \\
&= \underbrace{\bigl(\mathbb{E}[\hat{\theta}] - \theta\bigr)^2}_{\operatorname{Bias}(\hat{\theta})^2}
   + \underbrace{\mathbb{E}\bigl[(\hat{\theta} - \mathbb{E}[\hat{\theta}])^2\bigr]}_{\operatorname{Var}(\hat{\theta})} \\
&= \operatorname{Bias}(\hat{\theta})^2 + \operatorname{Var}(\hat{\theta}).
\end{aligned}
$$
