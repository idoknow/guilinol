/**
 * 梦幻旅程 V3 暗馆 4-DC 着色器模块（从 scenery.ts 拆分，严守单文件 ≤1500 行规范）。
 */

export const DOME_VERT = /* glsl */ `
      attribute float aWall;
      varying vec3 vLoc;
      varying vec3 vNor;
      varying float vWall;
      varying vec3 vCamLoc;
      uniform mat4 uSiteInv;
      void main() {
        vLoc = position;
        vNor = normal;
        vWall = aWall;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vCamLoc = (uSiteInv * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `

export const DOME_FRAG = /* glsl */ `
      precision highp float;
      uniform float uTime;
      uniform float uLevels[5];
      uniform float uChest;
      uniform float uDragon;
      uniform float uFever;
      uniform float uSteam;
      uniform vec3 uCarPos;
      uniform vec3 uCarDir;
      uniform float uDetail;

      varying vec3 vLoc;
      varying vec3 vNor;
      varying float vWall;
      varying vec3 vCamLoc;

      float sstep(float a, float b, float x) {
        return a < b ? smoothstep(a, b, x) : 1.0 - smoothstep(b, a, x);
      }

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float s = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 3; i++) {
          s += a * vnoise(p);
          p = rot * p * 2.03 + 13.7;
          a *= 0.5;
        }
        return s;
      }

      // 4 层深空视差星云 + 古星图鎏金星轨（打破物理墙壁边界！）
      vec3 deepStarPortal(vec2 uv, vec3 viewDirLoc, float t, float detail) {
        vec2 c = uv;
        float r = length(c);
        vec3 col = vec3(0.022, 0.042, 0.115);

        // 视差偏移：视线斜看时产生真实深空纵深
        vec2 par = vec2(viewDirLoc.z, viewDirLoc.y) / max(0.35, abs(viewDirLoc.x) + 0.35);

        // 旋涡银心极坐标
        float ang = atan(c.y, c.x);
        float swirl = ang + 2.6 * exp(-r * 0.55) - t * 0.24;
        float arm = 0.5 + 0.5 * sin(swirl * 2.0 + fbm(c * 1.4 + par * 0.4) * 2.2);
        float nebula = fbm(vec2(r * 1.3 - t * 0.08, swirl * 0.7) + par * 0.35);

        // 深靛星云 + 冰银旋臂 + 鎏金星尘芯
        vec3 nebCol = mix(vec3(0.08, 0.20, 0.46), vec3(0.55, 0.74, 0.98), pow(arm * nebula, 1.35));
        col += nebCol * exp(-r * 0.36) * 0.95;
        col += vec3(0.95, 0.78, 0.42) * exp(-r * r * 1.9) * (0.75 + 0.25 * sin(t * 2.1));
        col += vec3(0.88, 0.94, 1.0) * exp(-r * r * 11.0) * 1.15;

        // 古天文鎏金星轨细环
        float ring1 = sstep(0.032, 0.004, abs(r - 1.35));
        float ring2 = sstep(0.028, 0.004, abs(r - 2.25));
        float tick = smoothstep(0.92, 0.99, abs(sin((ang + t * 0.08) * 18.0)));
        col += vec3(0.90, 0.71, 0.33) * (ring1 * 0.55 + ring2 * (0.35 + 0.45 * tick));

        // 3~4 层视差璀璨繁星（无纹理纯解析）
        int layers = detail > 0.5 ? 4 : 2;
        for (int i = 0; i < 4; i++) {
          if (i >= layers) break;
          float depth = 1.0 + float(i) * 0.85;
          float spin = t * (0.045 + float(i) * 0.02);
          mat2 R = mat2(cos(spin), -sin(spin), sin(spin), cos(spin));
          vec2 st = R * (c + par * (0.55 * depth)) * (3.2 + float(i) * 2.1);
          vec2 id = floor(st);
          vec2 gv = fract(st) - 0.5;
          float rnd = hash21(id + float(i) * 71.3);
          if (rnd > 0.72) {
            vec2 off = (vec2(hash21(id + 3.1), hash21(id + 9.7)) - 0.5) * 0.58;
            float d = length(gv - off);
            float tw = 0.65 + 0.35 * sin(t * (2.5 + rnd * 5.0) + rnd * 40.0);
            float star = sstep(0.11, 0.008, d) * tw;
            vec3 sc = rnd > 0.9 ? vec3(1.0, 0.86, 0.55) : rnd > 0.82 ? vec3(0.55, 0.92, 1.0) : vec3(0.92, 0.96, 1.0);
            col += sc * star * (0.85 / sqrt(depth));
          }
        }
        return col;
      }

      void main() {
        vec3 p = vLoc;
        vec3 n = normalize(vNor);
        vec3 viewDir = normalize(vCamLoc - p);
        float t = uTime;

        // ── 五幕空间平滑权重（严丝合缝贴合 A/B/C/D 车道分区，全部正向 sstep 严守 GLSL 规范） ──
        float wMine   = smoothstep(0.7, 1.9, p.z);
        float wCanyon = smoothstep(-1.6, -0.4, p.z) * sstep(1.9, 0.7, p.z) * sstep(2.6, -0.4, p.x);
        float wStars  = smoothstep(-2.4, -0.8, p.z) * sstep(2.2, 0.9, p.z) * smoothstep(-0.6, 2.5, p.x);
        // 东墙整片偏星渊
        if (vWall > 1.5 && vWall < 2.5) {
          wStars = max(wStars, smoothstep(-3.8, -1.6, p.z));
        }
        float wTrain  = smoothstep(-3.8, -2.8, p.z) * sstep(-0.8, -1.8, p.z);
        float wGold   = sstep(-2.9, -4.0, p.z);
        float wSum = max(0.001, wMine + wCanyon + wStars + wTrain + wGold);
        wMine /= wSum; wCanyon /= wSum; wStars /= wSum; wTrain /= wSum; wGold /= wSum;

        // 映射每面墙的平铺 2D 纹理坐标
        vec2 uv = (abs(n.y) > 0.5) ? p.xz : (abs(n.x) > 0.5 ? p.zy : p.xy);

        // ① 幽蓝灵晶秘境：深蓝岩洞肌理 + 醒目流动翡翠冰蓝晶脉（杜绝左墙死灰）
        float rockM = fbm(uv * 0.62);
        float vein = pow(1.0 - abs(vnoise(uv * 0.92 + vec2(0.0, t * 0.08)) * 2.0 - 1.0), 3.6);
        vec3 cMine = mix(vec3(0.022, 0.062, 0.125), vec3(0.055, 0.145, 0.235), rockM);
        cMine += vec3(0.06, 0.86, 0.82) * vein * (0.62 + 0.45 * uLevels[0]);
        if (vWall < 0.5) {
          // 地面湿润倒影水光
          float rip = 0.5 + 0.5 * sin(p.x * 2.4 + t * 1.4 + rockM * 4.0);
          cMine += vec3(0.05, 0.42, 0.48) * rip * 0.26 * uLevels[0];
        }

        // ② 赤焰丹霞裂谷：层叠红砂岩脉 + 顶棚炽橙晚霞裂谷天窗
        float strata = sin(p.y * 4.2 + fbm(uv * 0.7) * 3.5);
        vec3 cCanyon = mix(vec3(0.22, 0.08, 0.06), vec3(0.56, 0.21, 0.11), 0.5 + 0.5 * strata);
        if (vWall > 4.5) {
          // 顶部裂开一道晚霞天窗
          float slit = sstep(2.6, 0.2, abs(p.z - 0.05 + sin(p.x * 0.45) * 0.45)) * sstep(2.5, -1.0, p.x);
          float cloud = fbm(p.xz * 0.45 + vec2(t * 0.08, 0.0));
          vec3 sunset = mix(vec3(0.95, 0.36, 0.14), vec3(1.0, 0.84, 0.52), cloud);
          cCanyon = mix(cCanyon, sunset * (0.7 + 0.55 * uLevels[1]), slit * 0.92);
        } else {
          // 下方微弱火光烘托
          cCanyon += vec3(0.85, 0.34, 0.10) * sstep(3.2, 0.2, p.y) * 0.18 * uLevels[1];
        }

        // ③ 苍穹星渊幻境：东墙与东半顶棚展开 4 层深空视差星云虫洞！
        vec3 cStars = vec3(0.025, 0.048, 0.125);
        if (vWall > 1.5 && vWall < 2.5) {
          vec2 portalUv = vec2(p.z - (-0.65), p.y - 3.55) * 0.75;
          cStars = deepStarPortal(portalUv, viewDir, t, uDetail);
        } else if (vWall > 4.5) {
          vec2 skyUv = vec2(p.x - 6.5, p.z + 0.4) * 0.48;
          cStars = deepStarPortal(skyUv, vec3(viewDir.y, viewDir.x, viewDir.z), t * 0.8, uDetail) * 0.88;
        } else {
          float sDust = fbm(uv * 0.65 + t * 0.04);
          cStars += vec3(0.16, 0.30, 0.58) * sDust * 0.55;
          // 地面星河微倒影
          if (vWall < 0.5) cStars += vec3(0.75, 0.60, 0.30) * smoothstep(0.62, 0.88, sDust) * 0.38;
        }

        // ④ 黄金蒸汽巨兽：暗炭铆钉钢壁 + 西墙熔炉炽红火光 + 翻滚蒸汽雾
        vec2 plate = fract(uv * 0.65);
        float seam = sstep(0.04, 0.0, min(plate.x, plate.y));
        float fogW = fbm(uv * 0.55 - vec2(t * 0.35, t * 0.12));
        vec3 cTrain = vec3(0.08, 0.075, 0.095) * (1.0 - 0.35 * seam);
        float furnace = sstep(9.0, 0.5, length(p - vec3(-11.8, 1.4, -2.3)));
        cTrain += vec3(1.0, 0.42, 0.12) * furnace * (0.45 + 0.5 * uLevels[3] + 0.35 * uSteam);
        cTrain += vec3(0.76, 0.66, 0.52) * fogW * (0.16 + 0.22 * uSteam) * sstep(4.8, 0.4, p.y);

        // ⑤ 失落黄金圣殿：黑曜石浮雕太阳金纹 + 克制熔金宝箱映光（严控亮度防柠檬黄爆白！）
        float stoneG = fbm(uv * 0.9);
        vec2 tile = abs(fract(uv * 0.5) - 0.5);
        float motif = sstep(0.06, 0.015, abs(max(tile.x, tile.y) - 0.36)) + sstep(0.04, 0.01, abs(length(tile) - 0.16));
        vec3 cGold = mix(vec3(0.08, 0.052, 0.028), vec3(0.15, 0.095, 0.045), stoneG);
        cGold += vec3(0.86, 0.58, 0.16) * motif * (0.24 + 0.42 * uLevels[4]);
        float chestGlow = exp(-length(p - vec3(8.0, 1.8, -3.5)) * 0.30) * uChest;
        cGold += vec3(0.95, 0.62, 0.15) * chestGlow * 0.30;
        if (vWall < 0.5) {
          cGold += vec3(0.78, 0.54, 0.16) * (0.06 + 0.10 * uChest) * (0.6 + 0.4 * sin(p.x * 3.0 - t));
        }

        // 按幕区亮度合成基础环境（压深暗场底色，拉开 3A 暗乘戏剧光影层次）
        float b0 = 0.26 + 0.78 * uLevels[0];
        float b1 = 0.26 + 0.78 * uLevels[1];
        float b2 = 0.28 + 0.86 * uLevels[2];
        float b3 = 0.24 + 0.76 * uLevels[3];
        float b4 = 0.26 + 0.68 * uLevels[4];
        vec3 color = cMine * wMine * b0 + cCanyon * wCanyon * b1 + cStars * wStars * b2 + cTrain * wTrain * b3 + cGold * wGold * b4;

        // ── ⑥ 隐藏真结局「天命龙脉 · 虹光圣殿觉醒」深靛夜穹 × 翡翠/熔金/朱砂流动极光丝带 ──
        if (uDragon > 0.01) {
          float isCeil = step(4.5, vWall);
          float highWall = smoothstep(2.0, 4.8, p.y) * (1.0 - isCeil) * sstep(-1.5, -4.0, p.z);
          float auraZone = clamp(isCeil * sstep(0.5, -2.5, p.z) + highWall * 0.85, 0.0, 1.0);
          float wv1 = sin(p.x * 0.65 + p.z * 0.5 - t * 1.45 + fbm(uv * 0.55 + t * 0.18) * 4.2);
          float wv2 = sin(p.x * 0.38 - p.z * 0.8 + t * 0.95 + fbm(uv * 0.35 - t * 0.14) * 3.4);
          float rib1 = smoothstep(0.25, 0.95, 0.5 + 0.5 * wv1);
          float rib2 = smoothstep(0.35, 0.95, 0.5 + 0.5 * wv2);
          vec3 jadeGold = mix(vec3(0.04, 0.88, 0.70), vec3(0.98, 0.70, 0.16), rib2);
          vec3 aurora = jadeGold * (0.28 + 0.72 * rib1) + vec3(0.90, 0.24, 0.16) * pow(rib1 * rib2, 2.0) * 0.45;
          // 高穹先压深为暗靛星穹再铺极光，低墙仅映柔和翠金微晕，绝不爆白！
          vec3 nightVault = vec3(0.03, 0.05, 0.11) + aurora * (isCeil > 0.5 ? 0.95 : 0.68);
          color = mix(color, nightVault, auraZone * uDragon * (isCeil > 0.5 ? 0.86 : 0.62));
          color += vec3(0.06, 0.42, 0.36) * (1.0 - auraZone) * wGold * uDragon * 0.14;
        }

        // ── 实时矿车前照探照双光锥（克制追光，绝不洗白近墙） ──
        vec3 toP = p - uCarPos;
        float dist = length(toP);
        vec3 dirP = toP / max(0.001, dist);
        float cone = smoothstep(0.66, 0.96, dot(dirP, normalize(uCarDir)));
        float atten = 1.0 / (1.0 + 0.08 * dist * dist);
        float nearAura = exp(-dist * 0.42) * 0.08;
        vec3 headLight = mix(vec3(0.98, 0.82, 0.54), vec3(0.96, 0.72, 0.28), uFever);
        color += headLight * (cone * atten * 0.32 + nearAura);
        // 电影柔光滚降护栏，杜绝任何像素过曝泛柠檬白
        color = color / (1.0 + color * 0.28);

        // 轻微墙角 AO 增强建筑体积感（顶棚星渊除外）
        float edgeY = smoothstep(0.0, 0.45, p.y) * (vWall > 4.5 ? 1.0 : sstep(5.55, 4.95, p.y));
        color *= mix(0.72, 1.0, edgeY);

        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `

export const SCULPT_VERT = /* glsl */ `
      attribute vec3 aMeta;
      varying vec3 vColor;
      varying vec3 vLoc;
      varying vec3 vNor;
      varying vec3 vMeta;
      varying vec3 vCamLoc;
      uniform mat4 uSiteInv;
      void main() {
        vColor = color;
        vLoc = position;
        vNor = normalize(normal);
        vMeta = aMeta;
        vCamLoc = (uSiteInv * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `

export const SCULPT_FRAG = /* glsl */ `
      precision highp float;
      uniform float uTime;
      uniform float uLevels[5];
      uniform float uChest;
      uniform float uDragon;
      uniform float uFever;
      uniform vec3 uCarPos;
      uniform vec3 uCarDir;

      varying vec3 vColor;
      varying vec3 vLoc;
      varying vec3 vNor;
      varying vec3 vMeta;
      varying vec3 vCamLoc;

      vec3 actRimColor(int id) {
        if (id == 0) return vec3(0.18, 0.92, 0.86);
        if (id == 1) return vec3(1.0, 0.56, 0.22);
        if (id == 2) return vec3(0.74, 0.84, 1.0);
        if (id == 3) return vec3(1.0, 0.68, 0.30);
        return vec3(1.0, 0.84, 0.36);
      }

      float actLevel(int id) {
        if (id == 0) return uLevels[0];
        if (id == 1) return uLevels[1];
        if (id == 2) return uLevels[2];
        if (id == 3) return uLevels[3];
        return uLevels[4];
      }

      void main() {
        int id = int(vMeta.x + 0.5);
        float metal = vMeta.y;
        float em = vMeta.z;
        float lv = actLevel(id);

        vec3 N = normalize(vNor);
        vec3 V = normalize(vCamLoc - vLoc);
        vec3 Lkey = normalize(vec3(0.35, 0.85, 0.38));

        // 柔和三阶电影级卡通-PBR 混合漫反射 + 丹霞沉积岩层 / 锻打铜金程序肌理
        float ndl = dot(N, Lkey) * 0.5 + 0.5;
        float diff = mix(0.22, 1.0, smoothstep(0.18, 0.85, ndl));
        vec3 skyTint = mix(vec3(0.28, 0.34, 0.52), vec3(1.02, 0.95, 0.84), N.y * 0.5 + 0.5);
        float texMod = 1.0;
        if (id == 1) {
          // 丹霞砂岩层理与自然岩石凹凸暗纹（杜绝塑料平涂）
          float band = sin(vLoc.y * 9.5 + sin(vLoc.x * 2.3 + vLoc.z * 2.1) * 1.6);
          texMod = 0.76 + 0.34 * (0.5 + 0.5 * band);
        } else if (metal > 0.55) {
          // 锻打黄铜/鎏金微纹理与暗部折痕对比
          float grain = 0.88 + 0.16 * sin(vLoc.x * 16.0 + vLoc.y * 12.0) * cos(vLoc.z * 14.0);
          texMod = grain;
        }

        // 矿车实时前照双光锥 + 金属镜面高光（Blinn-Phong）
        vec3 toP = vLoc - uCarPos;
        float dist = length(toP);
        vec3 Lcar = -toP / max(0.001, dist);
        float cone = smoothstep(0.58, 0.95, dot(-Lcar, normalize(uCarDir)));
        float atten = 1.0 / (1.0 + 0.055 * dist * dist);
        float carDiff = max(0.0, dot(N, Lcar)) * cone * atten * 1.25;
        vec3 Hcar = normalize(Lcar + V);
        float spec = pow(max(0.0, dot(N, Hcar)), mix(14.0, 56.0, metal)) * (0.22 + 1.45 * metal) * (cone * atten * 1.15 + 0.26);

        // 菲涅尔轮廓边缘光（极大提升立体层次与珍宝质感！）
        float fres = pow(1.0 - max(0.0, dot(N, V)), 2.8);
        vec3 rimCol = actRimColor(id);
        if (uDragon > 0.05 && id == 4) {
          rimCol = mix(rimCol, mix(vec3(0.14, 0.88, 0.74), vec3(1.0, 0.82, 0.30), 0.5 + 0.5 * sin(uTime * 2.5 + vLoc.x)), uDragon);
        }

        float actGain = 0.32 + 0.72 * lv;
        vec3 albedo = vColor * texMod;
        vec3 base = albedo * (diff * skyTint * actGain + carDiff * vec3(1.0, 0.88, 0.64));
        vec3 specCol = mix(vec3(1.0, 0.94, 0.80), albedo * 1.4, metal) * spec;
        vec3 rim = rimCol * fres * (0.22 + 0.54 * lv) * (0.45 + 0.75 * metal);
        vec3 emissive = albedo * em * (0.48 + 0.52 * lv + 0.18 * sin(uTime * 3.2 + vLoc.x * 1.7));

        // 宝箱爆发映照黄金圣殿雕塑（克制熔金暖辉 + 柔光滚降，保留全部黑曜石与浮雕阴影层次！）
        float chestRef = (id == 4 ? 1.0 : 0.10) * exp(-length(vLoc - vec3(8.0, 1.6, -3.5)) * 0.30) * uChest;
        vec3 col = base + specCol + rim + emissive + vec3(0.95, 0.64, 0.16) * chestRef * (0.16 + 0.22 * metal);
        col += vec3(0.96, 0.72, 0.26) * uFever * fres * 0.22;
        col = col / (1.0 + col * 0.24);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `

export const BEAMS_VERT = /* glsl */ `
      attribute vec3 aMeta;
      varying vec3 vColor;
      varying vec2 vUv;
      varying vec3 vLoc;
      varying vec3 vNor;
      varying vec3 vMeta;
      varying vec3 vCamLoc;
      uniform mat4 uSiteInv;
      void main() {
        vColor = color;
        vUv = uv;
        vLoc = position;
        vNor = normalize(normal);
        vMeta = aMeta;
        vCamLoc = (uSiteInv * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `

export const BEAMS_FRAG = /* glsl */ `
      precision highp float;
      uniform float uTime;
      uniform float uLevels[5];
      uniform float uChest;
      uniform float uDragon;
      uniform float uFever;
      uniform float uSteam;

      varying vec3 vColor;
      varying vec2 vUv;
      varying vec3 vLoc;
      varying vec3 vNor;
      varying vec3 vMeta;
      varying vec3 vCamLoc;

      void main() {
        int ch = int(vMeta.x + 0.5);
        float spd = vMeta.y;
        float pwr = vMeta.z;
        float gain = 0.0;
        if (ch == 0) gain = uLevels[0];
        else if (ch == 1) gain = uLevels[1];
        else if (ch == 2) gain = uLevels[2];
        else if (ch == 3) gain = uLevels[3] * (1.0 + 0.45 * uSteam);
        else if (ch == 4) gain = uLevels[4];
        else if (ch == 5) gain = uChest * (1.0 + 0.5 * uDragon + 0.35 * uFever);
        else if (ch == 6) gain = uDragon;
        else gain = 1.0;

        if (gain <= 0.005) discard;

        // 沿光束长度（v: 0=源头 → 1=末端）柔和淡出 + 近镜头防贴脸爆白淡出
        float along = smoothstep(0.0, 0.14, vUv.y) * pow(1.0 - vUv.y, 1.45);
        float camDist = length(vCamLoc - vLoc);
        float camFade = ch == 7 ? smoothstep(0.35, 1.4, camDist) : smoothstep(0.85, 3.0, camDist);
        // 体积感边缘柔化（面向相机最亮，轮廓渐透）
        vec3 V = (vCamLoc - vLoc) / max(0.001, camDist);
        float edge = ch == 7 ? 1.0 : pow(abs(dot(normalize(vNor), V)), 1.55);
        // 流动尘埃光丝条纹
        float streak = 0.72 + 0.28 * sin(vUv.x * 25.1327 + uTime * spd * 3.0) * sin(vUv.y * 8.0 - uTime * spd * 2.4);

        float alpha = clamp(along * camFade * edge * streak * gain * pwr * (ch == 7 ? 0.34 : 0.22), 0.0, 0.42);
        // 先把基色转 sRGB 再乘低 alpha（严禁在 premultiplied alpha 后跑 colorspace_fragment 导致暗边 8x 爆白！）
        vec3 srgbCol = pow(clamp(vColor, 0.0, 1.0), vec3(0.4545));
        gl_FragColor = vec4(srgbCol * alpha, alpha);
      }
    `

export const PARTICLES_VERT = /* glsl */ `
      attribute vec3 aVel;
      attribute vec4 aInfo;
      uniform float uTime;
      uniform float uLevels[5];
      uniform float uChest;
      uniform float uDragon;
      uniform float uFever;
      uniform float uSteam;
      uniform float uScale;

      varying vec3 vColor;
      varying float vAlpha;
      varying float vSpark;

      void main() {
        int kind = int(aInfo.x + 0.5);
        float ph = aInfo.y;
        float sz = aInfo.z;
        float ex = aInfo.w;
        vec3 p = position;
        float alpha = 0.0;
        vSpark = 1.0;
        vColor = color;

        if (kind == 0) {
          // ① 矿洞螺旋上升萤火孢子
          float cyc = fract((uTime * aVel.y * 0.28 + ph * 0.17));
          p.y = 0.25 + cyc * aVel.z;
          p.x += sin(uTime * 1.2 + ph) * aVel.x;
          p.z += cos(uTime * 1.0 + ph * 1.3) * aVel.x;
          alpha = sin(cyc * 3.14159) * (0.28 + 0.72 * uLevels[0]);
        } else if (kind == 1) {
          // ② 丹霞上升余烬火星
          float cyc = fract(uTime * aVel.y * 0.22 + ph * 0.23);
          p.y = 0.15 + cyc * aVel.z;
          p.x += sin(uTime * 2.4 + ph * 2.0) * aVel.x;
          p.z += cos(uTime * 1.9 + ph) * aVel.x * 0.6;
          alpha = sin(cyc * 3.14159) * (0.25 + 0.78 * uLevels[1]);
        } else if (kind == 2) {
          // ③ 星渊公转星尘 + 漂浮星点
          if (ex > 0.5) {
            float th = ph + uTime * aVel.y * (0.45 + 0.9 * uLevels[2]);
            p.z += cos(th) * aVel.x;
            p.y += sin(th) * aVel.x * aVel.z;
            alpha = (0.35 + 0.65 * uLevels[2]) * (0.65 + 0.35 * sin(uTime * 3.8 + ph * 5.0));
          } else {
            p.y += sin(uTime * 0.8 + ph) * 0.18;
            alpha = (0.25 + 0.75 * uLevels[2]) * (0.55 + 0.45 * sin(uTime * 4.5 + ph * 7.0));
          }
        } else if (kind == 3) {
          // ④ 蒸汽烟团与火花
          float cyc = fract(uTime * (0.45 + 0.35 * uSteam) + ph * 0.31);
          p.x += aVel.x * cyc;
          p.y += aVel.y * cyc - (ex > 0.5 ? 1.4 * cyc * cyc : 0.0);
          p.z += sin(uTime * 3.0 + ph) * 0.22 * cyc;
          vSpark = ex > 0.5 ? 1.0 : 0.0;
          alpha = sin(cyc * 3.14159) * (ex > 0.5 ? 0.85 : 0.36) * (0.22 + 0.78 * uLevels[3] + 0.3 * uSteam);
          sz *= ex > 0.5 ? 1.0 : (0.8 + cyc * 1.4);
        } else if (kind == 4) {
          // ⑤ 圣殿漫天金箔 + 宝箱喷涌黄金瀑布！
          if (ex > 0.5) {
            float cyc = fract(uTime * 0.68 + ph * 0.37);
            p += aVel * cyc;
            p.y -= 3.2 * cyc * cyc;
            alpha = sin(cyc * 3.14159) * uChest * (1.0 + 0.4 * uDragon + 0.3 * uFever);
            if (uDragon > 0.2) {
              vec3 dCol = mix(vec3(0.24, 0.92, 0.78), vec3(1.0, 0.82, 0.32), fract(ph * 1.7));
              vColor = mix(vColor, dCol, uDragon * 0.65);
            }
            sz *= 1.0 + 0.35 * uDragon;
          } else {
            float cyc = fract(uTime * aVel.y * 0.16 + ph * 0.19);
            p.y = 5.3 - cyc * aVel.z;
            p.x += sin(uTime * 1.6 + ph) * aVel.x;
            p.z += cos(uTime * 1.4 + ph * 1.2) * aVel.x;
            float glint = 0.45 + 0.55 * abs(sin(uTime * 5.0 + ph * 9.0));
            alpha = sin(cyc * 3.14159) * glint * (0.24 + 0.76 * uLevels[4] + 0.35 * uDragon);
            if (uDragon > 0.2) vColor = mix(vColor, vec3(0.28, 0.94, 0.80), uDragon * 0.35 * step(0.65, fract(ph)));
          }
        } else {
          // 5. 实时物理抛物线爆发星尘
          float age = uTime - ph;
          if (age >= 0.0 && age < 1.35) {
            p += aVel * age;
            p.y -= 2.8 * age * age;
            float k = 1.0 - age / 1.35;
            alpha = k * k * 1.2;
            sz *= 0.65 + 0.75 * k;
          }
        }

        vAlpha = clamp(alpha * 0.56, 0.0, 0.78);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float maxPx = vSpark > 0.5 ? 14.0 : 22.0;
        gl_PointSize = vAlpha > 0.01 ? clamp(sz * uScale / max(1.6, -mv.z * 82.0), 1.5, maxPx) : 0.0;
      }
    `

export const PARTICLES_FRAG = /* glsl */ `
      precision highp float;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vSpark;
      void main() {
        if (vAlpha <= 0.01) discard;
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(q, q);
        if (r2 > 1.0) discard;
        // 精致星芒微尘（严禁在 premultiplied alpha 后跑 colorspace_fragment 防止全屏暴雪爆白）
        float core = exp(-r2 * (vSpark > 0.5 ? 8.5 : 3.2));
        float crossStar = vSpark > 0.5 ? exp(-abs(q.x) * 9.0) * exp(-abs(q.y) * 2.4) + exp(-abs(q.y) * 9.0) * exp(-abs(q.x) * 2.4) : 0.0;
        float a = clamp((core + crossStar * 0.35) * vAlpha, 0.0, 0.72);
        vec3 srgbCol = pow(clamp(vColor, 0.0, 1.0), vec3(0.4545));
        gl_FragColor = vec4(srgbCol * a, a);
      }
    `
