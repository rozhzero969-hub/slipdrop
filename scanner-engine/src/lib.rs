//! Runs the receipt-finding network: a 256x256 picture in, three 128x128 maps out
//! (paper, paper edge, paper corner). Tensors are laid out height, width, channel.

use core::arch::wasm32::*;

const SIDE: usize = 256;
const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const STD: [f32; 3] = [0.229, 0.224, 0.225];

#[derive(Default, Clone)]
struct Tensor {
    h: usize,
    w: usize,
    c: usize,
    d: Vec<f32>,
}

enum Op {
    Conv { i: usize, o: usize, cin: usize, cout: usize, k: usize, s: usize, p: usize, hswish: bool, w: Vec<f32>, b: Vec<f32> },
    Depthwise { i: usize, o: usize, c: usize, k: usize, s: usize, p: usize, w: Vec<f32>, b: Vec<f32> },
    /// squeeze-excite, in place
    Excite { i: usize, c: usize, r: usize, w1: Vec<f32>, b1: Vec<f32>, w2: Vec<f32>, b2: Vec<f32> },
    /// pooled context of `i`, added to every pixel of `o`
    Context { i: usize, o: usize, c: usize, n: usize, w: Vec<f32>, b: Vec<f32> },
    /// o = upsample2(i) + skip
    UpAdd { i: usize, skip: usize, o: usize },
    /// o = [upsample2(i), skip]
    UpCat { i: usize, skip: usize, o: usize },
}

struct Engine {
    ops: Vec<Op>,
    t: Vec<Tensor>,
    input: Vec<u8>,
    out: Vec<f32>,
    scratch: Vec<f32>,
}

static mut ENGINE: Option<Engine> = None;

#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    let mut v = Vec::<u64>::with_capacity(n / 8 + 1);
    let p = v.as_mut_ptr() as *mut u8;
    core::mem::forget(v);
    p
}

fn half(h: u16) -> f32 {
    let (s, e, m) = ((h >> 15) as u32, ((h >> 10) & 31) as u32, (h & 1023) as u32);
    if e == 0 {
        let v = m as f32 * 2f32.powi(-24);
        return if s == 1 { -v } else { v };
    }
    f32::from_bits(s << 31 | (e + 112) << 23 | m << 13)
}

struct Reader<'a> { b: &'a [u8], p: usize }
impl Reader<'_> {
    fn n(&mut self) -> usize {
        let v = u32::from_le_bytes(self.b[self.p..self.p + 4].try_into().unwrap());
        self.p += 4;
        v as usize
    }
    fn f(&mut self, n: usize) -> Vec<f32> {
        let v = (0..n).map(|i| half(u16::from_le_bytes([self.b[self.p + 2 * i], self.b[self.p + 2 * i + 1]]))).collect();
        self.p += 2 * n;
        v
    }
}

/// Reads the model file. Returns the address the 256x256 RGBA picture has to be written to.
#[no_mangle]
pub unsafe extern "C" fn load(ptr: *const u8, len: usize) -> *mut u8 {
    let mut r = Reader { b: core::slice::from_raw_parts(ptr, len), p: 4 };
    let (count, slots) = (r.n(), r.n());
    let mut ops = Vec::with_capacity(count);
    for _ in 0..count {
        ops.push(match r.n() {
            0 => {
                let (i, o, cin, cout, k, s, p, a) = (r.n(), r.n(), r.n(), r.n(), r.n(), r.n(), r.n(), r.n());
                Op::Conv { i, o, cin, cout, k, s, p, hswish: a == 1, w: pack(&r.f(cin * cout * k * k), cin * k * k, cout), b: r.f(cout) }
            }
            1 => {
                let (i, o, c, k, s, p) = (r.n(), r.n(), r.n(), r.n(), r.n(), r.n());
                Op::Depthwise { i, o, c, k, s, p, w: r.f(c * k * k), b: r.f(c) }
            }
            2 => {
                let (i, c, n) = (r.n(), r.n(), r.n());
                Op::Excite { i, c, r: n, w1: pack(&r.f(c * n), c, n), b1: r.f(n), w2: pack(&r.f(c * n), n, c), b2: r.f(c) }
            }
            3 => {
                let (i, o, c, n) = (r.n(), r.n(), r.n(), r.n());
                Op::Context { i, o, c, n, w: pack(&r.f(c * n), c, n), b: r.f(n) }
            }
            4 => Op::UpAdd { i: r.n(), skip: r.n(), o: r.n() },
            _ => Op::UpCat { i: r.n(), skip: r.n(), o: r.n() },
        });
    }
    ENGINE = Some(Engine { ops, t: vec![Tensor::default(); slots], input: vec![0; SIDE * SIDE * 4], out: vec![0.0; 128 * 128 * 3], scratch: Vec::new() });
    #[allow(static_mut_refs)]
    ENGINE.as_mut().unwrap().input.as_mut_ptr()
}

/// Weights come as [k][n]; store them in strips of 8 output channels (padded with zeros).
fn pack(w: &[f32], k: usize, n: usize) -> Vec<f32> {
    let strips = n.div_ceil(8);
    let mut o = vec![0.0; strips * 8 * k];
    for s in 0..strips {
        for i in 0..k {
            for j in 0..8.min(n - s * 8) {
                o[(s * k + i) * 8 + j] = w[i * n + s * 8 + j];
            }
        }
    }
    o
}

#[inline(always)]
unsafe fn hswish(x: v128) -> v128 {
    let six = f32x4_splat(6.0);
    let g = f32x4_min(f32x4_max(f32x4_add(x, f32x4_splat(3.0)), f32x4_splat(0.0)), six);
    f32x4_mul(f32x4_mul(x, g), f32x4_splat(1.0 / 6.0))
}

/// out[rows][n] = a[rows][k] * w + b, optionally through hard-swish
unsafe fn gemm(a: &[f32], rows: usize, k: usize, w: &[f32], b: &[f32], n: usize, act: bool, out: &mut [f32]) {
    debug_assert!(a.len() >= rows * k && out.len() >= rows * n);
    let strips = n.div_ceil(8);
    let mut r = 0;
    while r < rows {
        let m = (rows - r).min(4);
        for s in 0..strips {
            let wp = w.as_ptr().add(s * k * 8);
            let mut acc = [[f32x4_splat(0.0); 2]; 4];
            macro_rules! kernel { ($($q:literal)*) => {{
                for i in 0..k {
                    let (w0, w1) = (v128_load(wp.add(i * 8) as *const v128), v128_load(wp.add(i * 8 + 4) as *const v128));
                    $(let x = v128_load32_splat(a.as_ptr().add((r + $q) * k + i) as *const u32);
                      acc[$q][0] = f32x4_add(acc[$q][0], f32x4_mul(x, w0));
                      acc[$q][1] = f32x4_add(acc[$q][1], f32x4_mul(x, w1));)*
                }
            }}; }
            match m { 4 => kernel!(0 1 2 3), 3 => kernel!(0 1 2), 2 => kernel!(0 1), _ => kernel!(0) }
            let left = 8.min(n - s * 8);
            let mut bias = [0f32; 8];
            bias[..left].copy_from_slice(&b[s * 8..s * 8 + left]);
            for q in 0..m {
                let mut v = [f32x4_add(acc[q][0], v128_load(bias.as_ptr() as *const v128)), f32x4_add(acc[q][1], v128_load(bias.as_ptr().add(4) as *const v128))];
                if act { v = [hswish(v[0]), hswish(v[1])]; }
                let o = out.as_mut_ptr().add((r + q) * n + s * 8);
                if left == 8 {
                    v128_store(o as *mut v128, v[0]);
                    v128_store(o.add(4) as *mut v128, v[1]);
                } else {
                    let mut tmp = [0f32; 8];
                    v128_store(tmp.as_mut_ptr() as *mut v128, v[0]);
                    v128_store(tmp.as_mut_ptr().add(4) as *mut v128, v[1]);
                    core::ptr::copy_nonoverlapping(tmp.as_ptr(), o, left);
                }
            }
        }
        r += m;
    }
}

fn shape(t: &mut Tensor, h: usize, w: usize, c: usize) {
    t.h = h; t.w = w; t.c = c;
    t.d.resize(h * w * c, 0.0);
}

unsafe fn depthwise(x: &Tensor, y: &mut Tensor, c: usize, k: usize, s: usize, p: usize, w: &[f32], b: &[f32]) {
    shape(y, (x.h + 2 * p - k) / s + 1, (x.w + 2 * p - k) / s + 1, c);
    for oy in 0..y.h {
        for ox in 0..y.w {
            let (ky0, kx0) = (p.saturating_sub(oy * s), p.saturating_sub(ox * s));
            let (ky1, kx1) = (k.min(x.h + p - oy * s), k.min(x.w + p - ox * s));
            let o = y.d.as_mut_ptr().add((oy * y.w + ox) * c);
            let mut j = 0;
            while j < c { // every channel count in this network divides by 8
                let mut a0 = v128_load(b.as_ptr().add(j) as *const v128);
                let mut a1 = v128_load(b.as_ptr().add(j + 4) as *const v128);
                for ky in ky0..ky1 {
                    let row = x.d.as_ptr().add((oy * s + ky - p) * x.w * c + j);
                    for kx in kx0..kx1 {
                        let xp = row.add((ox * s + kx - p) * c);
                        let wp = w.as_ptr().add((ky * k + kx) * c + j);
                        a0 = f32x4_add(a0, f32x4_mul(v128_load(xp as *const v128), v128_load(wp as *const v128)));
                        a1 = f32x4_add(a1, f32x4_mul(v128_load(xp.add(4) as *const v128), v128_load(wp.add(4) as *const v128)));
                    }
                }
                v128_store(o.add(j) as *mut v128, hswish(a0));
                v128_store(o.add(j + 4) as *mut v128, hswish(a1));
                j += 8;
            }
        }
    }
}

fn pool(x: &Tensor) -> Vec<f32> {
    let mut m = vec![0.0; x.c];
    for px in x.d.chunks_exact(x.c) {
        for (a, v) in m.iter_mut().zip(px) { *a += v; }
    }
    let n = 1.0 / (x.h * x.w) as f32;
    m.iter_mut().for_each(|a| *a *= n);
    m
}

/// Returns the address of 128*128*3 numbers between 0 and 1.
#[no_mangle]
pub unsafe extern "C" fn run() -> *const f32 {
    #[allow(static_mut_refs)]
    let e = ENGINE.as_mut().unwrap();
    shape(&mut e.t[0], SIDE, SIDE, 3);
    for (o, px) in e.t[0].d.chunks_exact_mut(3).zip(e.input.chunks_exact(4)) {
        for c in 0..3 { o[c] = (px[c] as f32 / 255.0 - MEAN[c]) / STD[c]; }
    }
    for op in &e.ops {
        match op {
            Op::Conv { i, o, cin, cout, k, s, p, hswish, w, b } => {
                let x = core::mem::take(&mut e.t[*i]);
                let mut y = core::mem::take(&mut e.t[*o]);
                if *k == 1 {
                    shape(&mut y, x.h, x.w, *cout);
                    gemm(&x.d, x.h * x.w, *cin, w, b, *cout, *hswish, &mut y.d);
                } else {
                    shape(&mut y, (x.h + 2 * p - k) / s + 1, (x.w + 2 * p - k) / s + 1, *cout);
                    let (n, yw) = (cin * k * k, y.w);
                    e.scratch.resize(yw * n, 0.0);
                    for oy in 0..y.h {
                        e.scratch.fill(0.0);
                        for ox in 0..yw {
                            for ky in 0..*k {
                                let sy = (oy * s + ky) as isize - *p as isize;
                                if sy < 0 || sy >= x.h as isize { continue; }
                                for kx in 0..*k {
                                    let sx = (ox * s + kx) as isize - *p as isize;
                                    if sx < 0 || sx >= x.w as isize { continue; }
                                    let (from, to) = ((sy as usize * x.w + sx as usize) * cin, ox * n + (ky * k + kx) * cin);
                                    e.scratch[to..to + cin].copy_from_slice(&x.d[from..from + cin]);
                                }
                            }
                        }
                        gemm(&e.scratch, yw, n, w, b, *cout, *hswish, &mut y.d[oy * yw * cout..]);
                    }
                }
                e.t[*i] = x;
                e.t[*o] = y;
            }
            Op::Depthwise { i, o, c, k, s, p, w, b } => {
                let x = core::mem::take(&mut e.t[*i]);
                let mut y = core::mem::take(&mut e.t[*o]);
                depthwise(&x, &mut y, *c, *k, *s, *p, w, b);
                e.t[*i] = x;
                e.t[*o] = y;
            }
            Op::Excite { i, c, r, w1, b1, w2, b2 } => {
                let m = pool(&e.t[*i]);
                let (mut a, mut g) = (vec![0.0; *r], vec![0.0; *c]);
                gemm(&m, 1, *c, w1, b1, *r, false, &mut a);
                a.iter_mut().for_each(|v| *v = v.max(0.0));
                gemm(&a, 1, *r, w2, b2, *c, false, &mut g);
                g.iter_mut().for_each(|v| *v = (*v / 6.0 + 0.5).clamp(0.0, 1.0));
                for px in e.t[*i].d.chunks_exact_mut(*c) {
                    for (v, k) in px.iter_mut().zip(&g) { *v *= k; }
                }
            }
            Op::Context { i, o, c, n, w, b } => {
                let m = pool(&e.t[*i]);
                let mut a = vec![0.0; *n];
                gemm(&m, 1, *c, w, b, *n, true, &mut a);
                for px in e.t[*o].d.chunks_exact_mut(*n) {
                    for (v, k) in px.iter_mut().zip(&a) { *v += k; }
                }
            }
            Op::UpAdd { i, skip, o } | Op::UpCat { i, skip, o } => {
                let cat = matches!(op, Op::UpCat { .. });
                let mut y = core::mem::take(&mut e.t[*o]);
                let (x, sk) = (&e.t[*i], &e.t[*skip]);
                let c = if cat { x.c + sk.c } else { x.c };
                shape(&mut y, sk.h, sk.w, c);
                for py in 0..sk.h {
                    for px in 0..sk.w {
                        let a = &x.d[((py / 2) * x.w + px / 2) * x.c..][..x.c];
                        let b = &sk.d[(py * sk.w + px) * sk.c..][..sk.c];
                        let out = &mut y.d[(py * sk.w + px) * c..][..c];
                        if cat {
                            out[..x.c].copy_from_slice(a);
                            out[x.c..].copy_from_slice(b);
                        } else {
                            for ((v, p), q) in out.iter_mut().zip(a).zip(b) { *v = p + q; }
                        }
                    }
                }
                e.t[*o] = y;
            }
        }
    }
    let last = &e.t[e.t.len() - 1].d;
    for (o, v) in e.out.iter_mut().zip(last) { *o = 1.0 / (1.0 + (-v).exp()); }
    e.out.as_ptr()
}
