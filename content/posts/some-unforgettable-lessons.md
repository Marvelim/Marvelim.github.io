---
title: Some Unforgettable Lessons
date: 2026-12-21
category: Short Notes
summary: A few things I want to remember about the Boltzmann distribution, optimal action values, and the bias–variance decomposition.
---

Every so often I come across something I’ve learned before and think, *I really should remember this.* I’m keeping those reminders here.

## Boltzmann distribution

[2026-10-20](#/note/boltzmann-distribution) · Statistical Mechanics

Compare two states and the partition function cancels, so $p_i/p_j = e^{-\beta(E_i-E_j)}$. Only the energy difference matters at a given temperature.

$$
\begin{aligned}
p_i &= \frac{e^{-\beta E_i}}{Z},
&
\beta &= \frac{1}{k_{\mathrm B}T},
\\[6pt]
Z &= \sum_j e^{-\beta E_j}.
\end{aligned}
$$

## What is Q*(s, a)?

[2026-11-05](#/note/2026-11-05-quick-notes) · Reinforcement Learning

The first action is fixed. The optimization is over what I do *after* taking it.

**Optimal action values.** $Q^*(s,a)$ is the maximum expected discounted return obtainable by taking action $a$ in state $s$ and following an optimal policy thereafter:

$$
Q^*(s,a)=\max_\pi\mathbb{E}_\pi\!\left[\sum_{t=0}^{\infty}\gamma^t R_{t+1}\mid S_0=s, A_0=a\right],\qquad 0\leq\gamma<1.
$$

For **deterministic** transitions, the next state $s'=f(s,a)$ is fixed, so a direct dynamic programming (DP) update suffices:

$$
Q_{k+1}(s,a)=r(s,a)+\gamma\max_{a'}Q_k(f(s,a),a').
$$

For **non-deterministic (stochastic)** transitions, taking the same step $(s,a)$ can lead to different states at the next stage, so the update must average over those possible next states:

$$
Q_{k+1}(s,a)=r(s,a)+\gamma\sum_{s'}P(s'\mid s,a)\max_{a'}Q_k(s',a').
$$

Here $r(s,a)=\mathbb{E}[R_{t+1}\mid S_t=s,A_t=a]$, and $k$ indexes DP iterations. At convergence, $Q_k=Q_{k+1}=Q^*$. An optimal policy always selects an action maximizing $Q^*(s,a)$ in state $s$:

$$
\pi^*(s)\in\operatorname*{arg\,max}_a Q^*(s,a).
$$

Ties may be broken arbitrarily, or a stochastic optimal policy may randomize among maximizing actions.

## MSE = Bias² + Variance

[2026-12-21](#/note/2026-12-21-mse-bias-2-variance-2fb34b) · Statistics

Add and subtract $\mathbb{E}[\hat{\theta}]$. The cross term disappears because the centered estimator has mean zero.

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
