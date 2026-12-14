"""将 NASA SVS 的 LOLA 高程叠加艺术化环形山。构建时传入 ldem_16_uint.tif，不在浏览器里下载。
原始地形：NASA’s Scientific Visualization Studio · Ernie Wright, CGI Moon Kit
https://svs.gsfc.nasa.gov/4720/ （16 像素/度，16 位无符号半米）
"""
from pathlib import Path
import sys
import numpy as np
from PIL import Image

rng = np.random.default_rng(196019)
W, H = 1920, 2048
CX, CY = 1200, 1024


def noise(size, pitch):
    """各频段独立随机，高频给陨坑内壁，低频给坡脚与月海。"""
    w, h = size
    lattice = rng.standard_normal((max(2, round(h/pitch)), max(2, round(w/pitch))), dtype='f')
    return np.asarray(Image.fromarray(lattice).resize(size, Image.Resampling.BICUBIC))


def highlands():
    # TIFF 像素按纬度连续存储；只读月背中纬度带，不解码整颗月球。
    dem = np.memmap(sys.argv[1], mode='r', offset=8 + 11520*870, dtype='<u2', shape=(1250, 5760))
    band = dem[:, 4000:5172].astype('f') / 2000 - 10
    def resize(arr, size):
        return np.asarray(Image.fromarray(arr).resize(size, Image.Resampling.BICUBIC))
    base = resize(band, (W,H))
    smoothed = resize(resize(band, (46,49)), (W,H))
    h = (base - smoothed) * 2.45 + smoothed * .84
    for wavelength, weight in [(56,.84), (15,.37), (6,.24), (2,.12)]:
        h += noise((W,H), wavelength) * weight
    return h


def impact(field, x, y, r, erosion):
    """月壤沉积在老坑上。坑壁分台阶，向外抛射的物质按方位角衰减。"""
    x += CX
    y += CY
    x0, x1 = max(0,int(x-2*r)), min(W,int(x+2*r)+1)
    y0, y1 = max(0,int(y-2*r)), min(H,int(y+2*r)+1)
    area = field[y0:y1,x0:x1]
    size = (x1-x0,y1-y0)
    v, u = np.ogrid[y0:y1,x0:x1]
    u, v = (u.astype('f') - x)/r, (v.astype('f') - y)/r
    a = np.arctan2(v,u)
    radial = np.hypot(u,v)
    ridge = np.zeros_like(radial)
    for freq, amp in [(3,.021),(5,.012),(8,.009),(16,.006),(31,.004),(58,.002)]:
        ridge += np.cos(a*freq + rng.random()*6.28) * amp
    sig = noise(size, max(1,r*.1))
    grit = noise(size, max(1,r*.034))
    talus = noise(size, 2)
    d = radial*(1+ridge) + .014*sig + .007*grit + .005*talus
    def smooth(l,r):
        f = np.clip((d-l)/(r-l), 0,1)
        return f*f*(3-2*f)
    def ridge_at(distance, width):
        return np.exp(-((d-distance)/width)**2)
    mature = np.clip((r-22)/66, 0,1)
    floor = .12 + .44*mature
    bowl = smooth(floor*.65,1)**1.45 - 1
    drop = np.minimum(32., r*(.39-.19*mature)) * erosion
    terrace = (.072*ridge_at(.71,.031) + .1*ridge_at(.818,.037) + .06*ridge_at(.89,.025))*mature
    lip = .305*ridge_at(.986,.095) + .092*ridge_at(1.08,.21)
    spokes = np.sin(a*43+sig*.3)+np.sin(a*109)+np.sin(a*181+grit*.24)
    rock = (.088*sig + .044*grit + .021*talus + spokes*.027)*ridge_at(.985,.34)
    uplift = .38*np.exp(-((radial+.03*sig+.013*grit)/.14)**2) * mature
    fill = np.clip(.94 - erosion*.29, .43,.87) * (1-smooth(.48,1.15))
    if r > 6:
        area += (np.median(area)-area)*fill
    area += (bowl + terrace + lip + rock + uplift) * drop


height = highlands()
# 主坑的位置是构图锚点，不随屏幕变化；远处次生坑在球面投影后自然压扁。
for crater in [(-660,110,101,.64),(-364,388,116,.73),(-83,462,82,.7),(382,278,144,.78),
               (-403,-365,104,.75),(266,-29,84,.92),(170,-339,65,.95),(-176,-258,55,.9),
               (-222,110,43,.8),(-117,-407,32,.9),(-22,268,37,.89),(-494,281,51,.86),
               (0,0,148,1),(-122,100,22,.91),(126,123,32,.85),(126,177,16,.93),
               (-193,-15,16,.76),(-18,-194,23,.84),(-49,-221,10,.9),(48,-266,13,.72)]:
    impact(height,*crater)
for _ in range(1600):
    x,y = rng.integers(0,W)-CX, rng.integers(0,H)-CY
    r = 3 + 19*rng.random()**5
    if x*x + y*y < 128**2 and r > 6:
        continue
    impact(height, x,y,r, rng.uniform(.42,.82))
# 斜照用数值高程而非预烘焙灰度照片；统一高度单位供视差和遮蔽采样。
encoded = np.clip(np.rint((height + 45) * 3.75), 0,255).astype('uint8')
Image.fromarray(encoded).save(Path(__file__).with_name('relief.png'))
