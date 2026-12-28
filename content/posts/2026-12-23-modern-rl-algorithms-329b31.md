---
title: Modern RL algorithms
date: 2026-12-23
category: Reinforcement Learning
summary: How do we estimate a policy gradient from sampled trajectories? From REINFORCE and baselines to one-step actor–critic and trust regions.
---

In modern reinforcement learning, one generally optimizes a policy $\pi(a \mid s, \theta)$. For episodic tasks, that is, tasks that can terminate in time, the objective that is generally optimized is the value function at the start of the task.

$$J(\theta) = v_{\pi}(S_0), \quad v_\pi (s) = \mathbb{E}_{a \sim \pi (\cdot \mid s, \theta)} q_\pi (s, a)$$

The advantage of this expansion is that the neural network typically fits $q_{\pi}(s, a)$, allowing us to glimpse the connection between $\pi$ and $q$.

## Policy gradient theorem

Consider the value function $s$ of any state $v_{\pi}(s)$ with respect to $\pi$ and take its derivative

$$
\begin{aligned}
\nabla v_{\pi}(s) &= \nabla \int_a  \pi (a \mid s, \theta) q_{\pi}(s, a) da \\
&= \int_a (\nabla \pi (a \mid s, \theta) \cdot q_{\pi} (s, a) + \pi (a \mid s, \theta) \cdot \nabla q_{\pi} (s, a)) da \\
&= \int_a (\nabla \pi (a \mid s, \theta) \cdot q_{\pi} (s, a) + \pi (a \mid s, \theta) \cdot \nabla (r (s, a) + \gamma \int_{s'} p (s' \mid s, a) v_\pi (s') ds')) da \\
&= \int_a (\nabla \pi (a \mid s, \theta) \cdot q_{\pi} (s, a) + \pi (a \mid s, \theta) \cdot \gamma\int_{s'} p (s' \mid s, a)  \nabla v_\pi (s') ds') da \\
&= \Phi(s) + \gamma \int_a \pi (a \mid s, \theta) \int_{s'} p (s' \mid s, a) \nabla v_{\pi} (s') ds'da \\
&= \Phi(s) + \gamma \int_a \int_{s'}  \pi (a \mid s, \theta) p (s' \mid s, a) \nabla v_{\pi} (s') ds'da \\
&= \Phi(s) + \gamma \int_{s'}\nabla v_{\pi} (s') ds'  \int_{a}  \pi (a \mid s, \theta) p (s' \mid s, a) da \\
&= \Phi(s) + \gamma \int_{s'} P(s \to s', 1) \nabla v_{\pi} (s') ds' \\
&= \Phi(s) + \gamma \int_{s'} P(s \to s', 1) (\Phi(s') + \gamma \int_{s''} P(s' \to s'', 1) \nabla v_{\pi} (s'') ds'') ds' \\
&= \Phi(s) + \gamma \int_{s'} P(s \to s', 1) \Phi(s') ds' + \gamma^2 \int_{s''} \int_{s'} P(s \to s', 1) P(s' \to s'', 1) \nabla v_{\pi} (s'') ds' ds'' \\
&= \Phi(s) + \gamma \int_{s'} P(s \to s', 1) \Phi(s') ds' + \gamma^2 \int_{s''} P(s \to s'', 2) \nabla v_{\pi} (s'')ds'' \\
\end{aligned}
$$

At this point, we can see that as expansion continues, the remainder term $\gamma < 1 \to $ converges:

$$\nabla v_{\pi}(s) = \sum_{k \geq 0} \gamma^k \int_{x} P(s \to x, k) \Phi(x) dx = \int_{x} \Phi(x)\sum_{k \geq 0} \gamma^k P (s \to x, k)dx = \int_x \Phi(x) T(x) dx$$

Observe $\int_x T(x) dx = \frac{1}{1 - \gamma}$; therefore, after extracting it, we can write a probability distribution $p(x)$:

$$
\begin{aligned}
\nabla v_\pi(s) &= \frac{1}{1-\gamma} \int_x p(x)\Phi(x)\,dx \\
&\propto \mathbb{E}_{x \sim p}\!\left[\int_a \nabla \pi(a \mid x, \theta)\cdot q_\pi(x, a)\,da\right] \\
&= \mathbb{E}_{x \sim p}\!\left[\int_a \pi(a \mid x, \theta)\nabla \ln \pi(a \mid x, \theta) q_\pi(x, a)\,da\right] \\
&= \mathbb{E}_{x \sim p,\, a \sim \pi(\cdot \mid x, \theta)}\!\left[\nabla \ln \pi(a \mid x, \theta)\, q_\pi(x, a)\right]
\end{aligned}
$$

After transforming to this step, we find that in essence we only need to sample a $x \to a$; as for how $x$ is specifically sampled, consider

$$
p(x) = \sum_{k \geq 0} (1 - \gamma)  \gamma^k P(s \to x, k) dx
$$

Consider a process like this: starting from $s$ each time, with probability $1 - \gamma$ stop, with $\gamma$ probability continue, and then at the step where it stops, reach $x$. It seems that sampling in this way alone can yield a good estimation.

## REINFORCE: Is this kind of sampling really useful?

However, we found that the drawback of doing this is that each time we have to start from $s$ to sample a $x$, and also start from $x$ to simulate $q_{\pi}(x, a)$. For the latter, we can sample a trajectory and estimate it using the true return, whereas for the former it is very slow.

Let us expand back to $p(x)$ and see what happens.

$$
\begin{aligned}
\nabla v_\pi(s)
&= \frac{1}{1-\gamma}\,\mathbb{E}_{x \sim p,\, a \sim \pi(\cdot \mid x, \theta)}\!\left[\nabla \ln \pi(a \mid x, \theta)\, q_\pi(x, a)\right] \\
&= \frac{1}{1-\gamma}\int_x \left(\sum_{k \ge 0} (1-\gamma)\gamma^k P(s \to x, k)\right) \mathbb{E}_{a \sim \pi(\cdot \mid x, \theta)}\!\left[\nabla \ln \pi(a \mid x, \theta)\, q_\pi(x, a)\right] dx \\
&= \sum_{k \ge 0} \gamma^k \int_x P(S_k = x \mid S_0 = s, \pi)\, \mathbb{E}_{a \sim \pi(\cdot \mid x, \theta)}\!\left[\nabla \ln \pi(a \mid x, \theta)\, q_\pi(x, a)\right] dx \\
&= \sum_{k \ge 0} \gamma^k\, \mathbb{E}_{\tau \sim \pi}\!\left[\nabla \ln \pi(A_k \mid S_k, \theta)\, q_\pi(S_k, A_k)\right] \\
&= \mathbb{E}_{\tau \sim \pi}\!\left[\sum_{k \ge 0} \gamma^k\, \nabla \ln \pi(A_k \mid S_k, \theta)\, q_\pi(S_k, A_k)\right]
\end{aligned}
$$

There are two particularly subtle points:

- Sampling $S_k$ is equivalent to sampling a trajectory and then selecting one step
- $q_{\pi}$ can directly use the terminal return $G_t$ to estimate

Therefore, we can obtain the REINFORCE algorithm: each time, sample a trajectory based on $\pi$, then compute the gradient to optimize.

$$
\begin{array}{l}
\hline
\textbf{Algorithm: REINFORCE} \\
\hline
\text{初始化参数 } \theta\text{，学习率 } \alpha > 0 \\
\textbf{loop} \\
\quad \text{按 } \pi(\cdot \mid \cdot, \theta) \text{ 生成一整局 } S_0, A_0, R_1, \dots, S_{T-1}, A_{T-1}, R_T \\
\quad \textbf{for } t = 0, \dots, T - 1 \textbf{ do} \\
\qquad G \leftarrow \sum_{k=t+1}^{T} \gamma^{k-t-1} R_k \\
\qquad \theta \leftarrow \theta + \alpha \gamma^t G \nabla_\theta \ln \pi(A_t \mid S_t, \theta) \\
\quad \textbf{end for} \\
\textbf{end loop} \\
\hline
\end{array}
$$

## REINFORCE with baseline

Finally, we obtain

$$\nabla v_{\pi}(s) = \mathbb{E}_{\tau \sim \pi}\!\left[\sum_{k \ge 0} \gamma^k\, \nabla \ln \pi(A_k \mid S_k, \theta)\, q_\pi(S_k, A_k)\right]$$

This equation is not very stable during training because $q_{\pi}$ its value itself has a relatively large impact on optimization. However, if we subtract a constant $q_{\pi} (S_k, A_k)$ from all $b(S_k)$, the gradient remains unchanged, while the sampling variance decreases.

So in practice, we estimate the value function $v(s, w)$, and then at each step we simultaneously fit the policy network and the value network, and then subtract $Q$ from $v$, which is equivalent to obtaining the advantage of each action:

$$\nabla v_{\pi}(s) = \mathbb{E}_{\tau \sim \pi}\!\left[\sum_{k \ge 0} \gamma^k\, \nabla \ln \pi(A_k \mid S_k, \theta)\, Adv_\pi(S_k, A_k)\right]$$


$$
\begin{array}{l}
\hline
\textbf{Algorithm:}\;\text{REINFORCE with Baseline (episodic)} \\
\hline
\textbf{Input:}\;\text{可微策略 } \pi(a \mid s, \theta)\text{，可微状态值函数 } \hat{v}(s, w)\text{，步长 } \alpha^\theta, \alpha^w > 0\text{，折扣因子 } \gamma \in (0, 1] \\
\hline
\text{1:}\;\;\text{初始化策略参数 } \theta \in \mathbb{R}^{d'}\text{ 与值函数参数 } w \in \mathbb{R}^d \\
\text{2:}\;\;\textbf{loop}\;\text{（对每个 episode）} \\
\text{3:}\;\;\quad\text{按 } \pi(\cdot \mid \cdot, \theta) \text{ 生成一整局轨迹 } S_0, A_0, R_1, \dots, S_{T-1}, A_{T-1}, R_T \\
\text{4:}\;\;\quad\textbf{for } t = 0, 1, \dots, T - 1 \textbf{ do} \\
\text{5:}\;\;\qquad G \leftarrow \sum_{k=t+1}^{T} \gamma^{k-t-1} R_k \\
\text{6:}\;\;\qquad \delta \leftarrow G - \hat{v}(S_t, w) \\
\text{7:}\;\;\qquad w \leftarrow w + \alpha^w \delta \nabla_w \hat{v}(S_t, w) \\
\text{8:}\;\;\qquad \theta \leftarrow \theta + \alpha^\theta \gamma^t \delta \nabla_\theta \ln \pi(A_t \mid S_t, \theta) \\
\text{9:}\;\;\quad\textbf{end for} \\
\text{10:}\;\textbf{end loop} \\
\hline
\end{array}
$$

## Single-Step Actor-Critic: Do We Really Need Terminal Returns?

Above, our $q_{\pi}$ was an unbiased estimate given by the return from simulating to the end. However, since we already have the $v$ estimation, we can also directly use the TD(0) approach to give a one-step bootstrapping estimate. This is the so-called (single-step) Actor-Critic method. This method is on-policy:

$$
\begin{array}{l}
\hline
\textbf{Algorithm:}\;\text{One-step Actor-Critic (episodic)} \\
\hline
\textbf{Input:}\;\text{可微策略 } \pi(a \mid s, \theta)\text{，可微状态值函数 } \hat{v}(s, w)\text{，步长 } \alpha^\theta, \alpha^w > 0\text{，折扣因子 } \gamma \in (0, 1] \\
\hline
\text{1:}\;\;\text{初始化策略参数 } \theta \in \mathbb{R}^{d'}\text{ 与值函数参数 } w \in \mathbb{R}^d \\
\text{2:}\;\;\textbf{loop}\;\text{（对每个 episode）} \\
\text{3:}\;\;\quad\text{初始化状态 } S\text{（回合起点），令 } I \leftarrow 1 \\
\text{4:}\;\;\quad\textbf{while } S \text{ 不是终止状态 } \textbf{do} \\
\text{5:}\;\;\qquad A \sim \pi(\cdot \mid S, \theta) \\
\text{6:}\;\;\qquad\text{执行动作 } A\text{，观测到下一状态 } S' \text{ 与奖励 } R \\
\text{7:}\;\;\qquad \delta \leftarrow R + \gamma \hat{v}(S', w) - \hat{v}(S, w) \quad \text{（若 } S' \text{ 为终止状态，则 } \hat{v}(S', w) \triangleq 0\text{）} \\
\text{8:}\;\;\qquad w \leftarrow w + \alpha^w \delta \nabla_w \hat{v}(S, w) \\
\text{9:}\;\;\qquad \theta \leftarrow \theta + \alpha^\theta I \delta \nabla_\theta \ln \pi(A \mid S, \theta) \\
\text{10:}\;\qquad I \leftarrow \gamma I \\
\text{11:}\;\qquad S \leftarrow S' \\
\text{12:}\;\quad\textbf{end while} \\
\text{13:}\;\textbf{end loop} \\
\hline
\end{array}
$$

## TRPO: How to Avoid Too Large a One-Step Policy Change

The above is theoretically correct, but if a single update step is too large, the policy may collapse and become unable to generate anything ever again. In other words, on-policy methods also need some measure to constrain the policy to update slowly.

We can use KL divergence. We all know forward KL and backward KL, where forward $P\log (P/Q)$ prevents $P > 0, Q \to 0$, while backward affects $Q>0, P \to 0$. Therefore, backward KL is mode-seeking, while forward is mode-covering, and choosing forward KL is better.

