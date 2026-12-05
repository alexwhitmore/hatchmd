# Solar sizing

Daily use is about 6 kWh. With 4 peak sun hours, the array needs $P = E / h$ watts.

$$
P = \frac{6000\ \text{Wh}}{4\ \text{h}} \times 1.25 = 1875\ \text{W}
$$

The 1.25 covers inverter loss and cloudy days.

```mermaid
flowchart LR
  Panels[Panels 1.9 kW] --> Controller[Charge controller]
  Controller --> Battery[Battery 15 kWh]
  Battery --> Inverter
  Inverter --> House
  Inverter --> Shop
```

Part of [[Cabin]].
