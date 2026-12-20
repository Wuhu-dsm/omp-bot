//! 船闸开启前先停靠近车道，让已上桥的车离开。雨天扩大车辆间距。
const FORK: f32 = 4.;
const STOP: f32 = 8.3;
const EXIT: f32 = 11.1;
const ENTRY: [[f32; 4]; 6] = [
    [-4., 3440., 976., 399.],
    [0., 2700., 907., 365.],
    [1., 2450., 956., 303.],
    [2.2, 2136., 933., 235.],
    [3.2, 1920., 907., 160.],
    [FORK, 1785., 892., 131.],
];
const BRIDGE: [[f32; 4]; 7] = [
    [5.3, 1540., 875., 81.],
    [6., 1386., 861., 47.],
    [7., 1181., 856., 44.],
    [STOP, 856., 853., 42.],
    [10., 714., 853., 39.],
    [EXIT, 606., 855., 39.],
    [13.5, 315., 866., 38.],
];
const COAST: [[f32; 4]; 5] = [
    [5.1, 1554., 901., 111.],
    [5.7, 1397., 915., 116.],
    [6.6, 1319., 962., 142.],
    [7.8, 1156., 1109., 248.],
    [8.6, 1014., 1246., 302.],
];

#[derive(Clone, Copy, Default)]
pub(super) struct Car {
    distance: f32,
    coast: bool,
    selected: bool,
    pub parked: bool,
    pub braking: bool,
}
impl Car {
    pub fn turning(self) -> bool {
        self.coast && self.distance > 5.22
    }
}

#[derive(PartialEq, Default)]
enum Crossing {
    #[default]
    Idle,
    Approach,
    Block,
    Raise,
    Open,
    Lower,
    Clear,
}

pub(super) struct Traffic {
    pub cars: [Car; 7],
    pub follow: Option<usize>,
    crossing: Crossing,
    pub raining: bool,
    pub rain: f32,
    pub lift: f32,
    pub boat: f32,
    pub gate: f32,
}
impl Default for Traffic {
    fn default() -> Self {
        let mut cars = [0., 5.9, 9., 11.8, 4.6, 3.2, 1.5].map(|distance| Car {
            distance,
            ..Car::default()
        });
        cars[0].parked = true;
        cars[4].coast = true;
        Self {
            cars,
            follow: None,
            crossing: Crossing::Idle,
            raining: false,
            rain: 0.,
            lift: 0.,
            boat: 0.,
            gate: 0.,
        }
    }
}

impl Traffic {
    /// 路程、两维位置和车身宽度共同插值。路边车位留给第一辆车。
    pub fn pose(&self, i: usize) -> [f32; 3] {
        let car = self.cars[i];
        let branch = if car.coast { &COAST[..] } else { &BRIDGE[..] };
        let mut a = ENTRY[0];
        let mut b = ENTRY[1];
        for &point in ENTRY[2..].iter().chain(branch) {
            if b[0] >= car.distance {
                break;
            }
            (a, b) = (b, point);
        }
        let t = (car.distance - a[0]) / (b[0] - a[0]);
        let [x, mut y, w] = [1, 2, 3].map(|j| a[j] + t * (b[j] - a[j]));
        if i != 0 && car.distance < 1. {
            y += ((1. - car.distance) * 135.).min(135.);
        }
        [x, y, w]
    }
    pub fn at_fork(&self) -> bool {
        self.follow
            .is_some_and(|i| self.cars[i].distance == FORK && !self.cars[i].selected)
    }
    pub fn track(&mut self, i: usize) {
        self.cars[i].parked = false;
        self.cars[i].selected = self.cars[i].distance > FORK;
        self.follow = Some(i);
    }
    pub fn choose(&mut self, coast: bool) {
        if self.follow.is_none() {
            self.track(0);
        }
        let car = &mut self.cars[self.follow.unwrap()];
        if car.distance <= FORK {
            car.selected = true;
            car.coast = coast;
        }
    }
    pub fn request(&mut self, reduced: bool) {
        use Crossing::*;
        if reduced {
            self.follow = None;
            let open = self.crossing != Open;
            self.crossing = if open { Open } else { Clear };
            self.gate = if open { 1. } else { 0. };
            self.lift = self.gate;
            self.boat = if open { 2. } else { 4. };
            if open {
                let mut next = EXIT;
                let mut queue = self.cars.each_mut();
                queue.sort_by(|a, b| a.distance.total_cmp(&b.distance));
                for car in queue {
                    if !car.coast && car.distance > STOP {
                        car.distance = car.distance.max(next);
                        next = car.distance + 1.12 + 0.36 * self.rain;
                    }
                }
            }
        } else if matches!(self.crossing, Idle | Clear) {
            self.crossing = Approach;
            self.boat = 0.;
            self.follow = None;
        }
    }
    pub fn advance(&mut self, dt: f32) {
        use Crossing::*;
        self.rain += (u8::from(self.raining) as f32 - self.rain) * (1. - (-dt * 2.1).exp());
        match self.crossing {
            Idle => {}
            Approach => {
                self.boat = (self.boat + dt * 1.1).min(1.);
                if self.boat == 1. {
                    self.crossing = Block;
                }
            }
            Block => {
                self.gate = (self.gate + dt * 2.).min(1.);
                if self.gate == 1.
                    && !self
                        .cars
                        .iter()
                        .any(|c| !c.coast && c.distance > STOP && c.distance < EXIT)
                {
                    self.crossing = Raise;
                }
            }
            Raise => {
                self.lift = (self.lift + dt * 0.78).min(1.);
                if self.lift == 1. {
                    self.crossing = Open;
                }
            }
            Open => {
                self.boat = (self.boat + dt * 0.92).min(3.);
                if self.boat == 3. {
                    self.crossing = Lower;
                }
            }
            Lower => {
                self.lift = (self.lift - dt * 0.86).max(0.);
                if self.lift == 0. {
                    self.crossing = Clear;
                }
            }
            Clear => {
                self.gate = (self.gate - dt * 2.4).max(0.);
                self.boat = (self.boat + dt * 0.6).min(4.);
            }
        }
        let closed = self.gate > 0. || self.crossing == Block;
        let mut queue = [0, 1, 2, 3, 4, 5, 6];
        queue.sort_by(|&a, &b| self.cars[b].distance.total_cmp(&self.cars[a].distance));
        let mut lanes = [f32::INFINITY; 2];
        for i in queue {
            let mut c = self.cars[i];
            if c.parked {
                continue;
            }
            let before = c.distance < FORK;
            let lane = c.coast as usize;
            let mut end = if before {
                lanes[0].min(lanes[1])
            } else {
                lanes[lane]
            } - (1.12 + 0.36 * self.rain);
            if self.follow == Some(i) && !c.selected {
                end = end.min(FORK);
            }
            if closed && !c.coast && c.distance <= STOP {
                end = end.min(STOP);
            }
            let speed = if before { 1.65 } else { 1.93 } * (1. - 0.24 * self.rain);
            c.distance = c.distance.max((c.distance + dt * speed).min(end));
            c.braking = end - c.distance < 0.1;
            lanes[lane] = c.distance;
            if c.distance >= if c.coast { 8.6 } else { 13.5 } {
                if self.follow == Some(i) {
                    self.follow = None;
                }
                c.parked = i == 0;
                let last = self
                    .cars
                    .iter()
                    .filter(|o| !o.parked)
                    .fold(-0.8_f32, |min, o| min.min(o.distance));
                c.distance = if c.parked { 0. } else { last - 1.6 };
                c.coast = closed || !c.coast && i == 3;
            }
            self.cars[i] = c;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follow_waits_at_the_fork_and_only_reroutes_the_chosen_car() {
        for coast in [true, false] {
            let mut traffic = Traffic::default();
            traffic.track(0);
            for _ in 0..240 {
                traffic.advance(1. / 60.);
            }
            assert!(traffic.at_fork());
            let prior = traffic.cars[1].coast;
            traffic.choose(coast);
            assert_eq!(traffic.cars[1].coast, prior);
            for _ in 0..84 {
                traffic.advance(1. / 60.);
            }
            let [_, y, _] = traffic.pose(0);
            assert!(traffic.cars[0].distance > 6.);
            assert!(if coast { y > 930. } else { y < 860. });
        }
    }

    #[test]
    fn lift_interlocks_and_rain_increases_braking_distance() {
        let gaps = [false, true].map(|raining| {
            let mut traffic = Traffic {
                raining,
                ..Default::default()
            };
            traffic.request(false);
            let mut waiting = false;
            let mut gap = 0.;
            for frame in 1..=600 {
                traffic.advance(1. / 60.);
                if traffic.lift > 0. {
                    assert!(
                        traffic
                            .cars
                            .iter()
                            .all(|c| c.coast || c.distance <= STOP || c.distance >= EXIT)
                    );
                    waiting |= traffic.cars.iter().any(|c| c.braking);
                }
                if traffic.boat > 1. && traffic.boat < 3. {
                    assert_eq!(traffic.lift, 1.);
                }
                if frame == 270 {
                    let mut queue = traffic
                        .cars
                        .iter()
                        .filter(|c| !c.parked && !c.coast)
                        .map(|c| c.distance)
                        .collect::<Vec<_>>();
                    queue.sort_by(|a, b| b.total_cmp(a));
                    gap = queue[0] - queue[1];
                }
            }
            assert!(waiting);
            assert_eq!(traffic.gate, 0.);
            assert!(traffic.cars.iter().any(|c| c.distance > STOP));
            gap
        });
        assert!(gaps[1] > gaps[0]);
    }
}
