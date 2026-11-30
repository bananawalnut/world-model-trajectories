# Calibrating a field instrument

Ada Rivera defines the reference reading as a calibration value.

$$
\mathcal{S} \coloneqq \{s \mid s \text{ is a station}\}
$$

For each station, the adjusted reading $r_s(v)$ is used only if the sensor
passes the calibration check.

The adjusted reading equals the reference reading when
$r_s(v) =
\operatorname{reference}_s(v)$.

Then compare the two adjustments:

$$\operatorname{Adjust}(R) \coloneqq \arg\min_{R'} \sum_{s\in\mathcal{S}}|r'_s(v)-\operatorname{reference}_s(v)|.$$
$$\mathcal{L} \coloneqq \sum_{s\in\mathcal{S}}|r_s(v)-\operatorname{reference}_s(v)|.$$

$Adjust_s(v)$ $\coloneqq$ the reading at this station after calibration.

We use $Adjust_s(v)$ when comparing a station with its calibrated baseline.
The loss $\mathcal{ L }$ is reported separately.

Corollary 1.
If a single station’s deviation becomes zero, its contribution to the loss is zero.

Theorem 1.
If every station’s deviation is zero, the total loss is zero.

Could drift invalidate that comparison over time?
