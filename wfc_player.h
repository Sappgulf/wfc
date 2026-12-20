#ifndef WFC_PLAYER_H
#define WFC_PLAYER_H

/* The player adds continuous light and movement over the solved grid. Still
 * exports use their existing palette and exact tile pixels. */
typedef struct {
    double u, v, t, band;
    int x, y, tile;
    uint32_t grain;
} PlayerPixel;

static double player_unit(double v) { return fmin(1.0, fmax(0.0, v)); }

static double player_smooth(double v) {
    v = player_unit(v);
    return v * v * (3 - 2 * v);
}

static double player_fract(double v) { return v - floor(v); }

static double player_band(int x, int y, int fallback) {
    x = x < 0 ? 0 : x >= W_ ? W_ - 1 : x;
    y = y < 0 ? 0 : y >= H_ ? H_ - 1 : y;
    uint64_t domain = dom_[IDX(x, y)];
    return pc64(domain) == 1 ? tiles_[__builtin_ctzll(domain)].e[0] >> 4 : fallback;
}

static double player_interpolated_band(double x, double y, int fallback) {
    int bx = (int)floor(x), by = (int)floor(y);
    double fx = player_smooth(x - bx), fy = player_smooth(y - by);
    double a = player_band(bx, by, fallback) * (1 - fx) + player_band(bx + 1, by, fallback) * fx;
    double b = player_band(bx, by + 1, fallback) * (1 - fx) + player_band(bx + 1, by + 1, fallback) * fx;
    return (a * (1 - fy) + b * fy) / 7.0;
}

static RGB player_palette(const RGB *colors, int count, double value) {
    double position = player_unit(value) * (count - 1);
    int lower = (int)position;
    return lower == count - 1 ? colors[lower] :
        lerp(colors[lower], colors[lower + 1], position - lower);
}

static RGB player_aurora(PlayerPixel p) {
    double sky = player_smooth(1 - p.v);
    RGB c = lerp((RGB){12, 24, 53}, (RGB){4, 7, 25}, sky);
    if (p.grain % 487 < 2 && p.v < 0.82)
        c = lerp(c, (RGB){158, 197, 222}, 0.38 + 0.24 * sin(p.t * 2 + p.grain % 137));
    for (int i = 0; i < 3; i++) {
        double u = p.u + 0.07 * i;
        double fold = sin(8 * u + p.t * (0.58 + 0.17 * i)) * 0.072 +
                      sin(17 * u - p.t * 0.38 + 1.9 * i) * 0.068;
        double edge = 0.39 + i * 0.10 + fold + p.band * 0.13;
        double d = p.v - edge;
        double fiber = 0.68 + 0.32 * sin(123 * u + 7 * sin(14 * u + p.t * .29));
        double curtain = exp(-fabs(d) * (d > 0 ? 19 : 9)) * fiber *
                         (0.48 + 0.5 * player_smooth(p.band + 0.22));
        RGB teal = i == 2 ? (RGB){62, 114, 208} : (RGB){30, 197, 145};
        RGB crest = i == 2 ? (RGB){194, 122, 230} : (RGB){155, 252, 202};
        c = lerp(c, lerp(teal, crest, exp(-fabs(d) * 55)), curtain * 0.92);
    }
    double horizon = 0.86 + .027 * sin(p.u * 33) + .018 * sin(77 * p.u) + .011 * sin(119 * p.u);
    if (p.v > horizon) c = lerp(c, (RGB){5, 9, 22}, player_smooth((p.v - horizon) * 95));
    return c;
}

static RGB player_galaxy(PlayerPixel p) {
    double dx = p.u - 0.51, dy = (p.v - 0.47) * 0.84;
    double radius = hypot(dx, dy), angle = atan2(dy, dx);
    double arms = 0.5 + 0.5 * cos(3 * angle - radius * 23 + p.t * .24 + p.band);
    double clouds = 0.35 + 0.65 * p.band;
    double gas = (0.14 + 0.86 * arms * arms) * clouds * exp(-radius * 2.9);
    RGB c = lerp((RGB){8, 11, 28}, lerp((RGB){51, 63, 141}, (RGB){177, 73, 151}, arms), gas);
    c = lerp(c, (RGB){254, 206, 171}, 0.83 * exp(-radius * 17));
    if (p.grain % 221 < 3) {
        double twinkle = 0.50 + 0.42 * sin(p.t * 2.5 + p.grain % 163);
        c = lerp(c, p.grain & 1 ? STAR_WARM : STAR_COOL, twinkle);
    }
    return c;
}

static RGB player_matrix(PlayerPixel p) {
    const int column = p.x / 6, row = p.y / 8;
    uint32_t lane = hash3((uint32_t)column, 1, 355);
    double head = player_fract(p.t * (0.18 + (lane % 13) * 0.009) + (lane % 97) / 97.0);
    double tail = player_fract(head - p.v);
    double falloff = player_unit(1 - tail * (2.9 + p.band));
    uint32_t glyph = hash3((uint32_t)column, (uint32_t)row, (uint32_t)(p.t * 4));
    bool ink = p.x % 6 != 5 && p.y % 8 != 7 && ((glyph >> ((p.x % 6 + (p.y % 8) * 3) % 29)) & 1u);
    RGB c = lerp((RGB){4, 11, 14}, (RGB){13, 54, 33}, p.band * 0.70);
    if (ink) {
        RGB lit = lerp((RGB){15, 147, 78}, (RGB){213, 255, 204}, player_smooth((falloff - 0.76) * 4));
        c = lerp(c, lit, 0.14 + falloff * 0.86);
    }
    return c;
}

static RGB player_heat(PlayerPixel p, bool fire) {
    double u = p.u, v = p.v;
    double twist = sin(u * 24 + v * 19 + p.t * 5) * .055 +
                   sin(u * 66 - v * 32 + p.t * 7) * .027;
    double heat = p.band * .82 + twist;
    if (fire) {
        double plume = .67 + .14 * sin(u * 15 - p.t * 1.7) + .056 * sin(u * 55 + p.t * 5);
        heat = player_unit(heat + (v - plume) * .98 + .07) * .98;
        if (p.grain % 697 < 3 && v > .28 && v < plume && sin(p.t * 4 + v * 33) > .15)
            return lerp((RGB){135, 43, 22}, (RGB){245, 171, 66}, p.band);
        return player_palette(FIREPAL, 8, heat);
    }
    double fissure = fabs(sin(36 * u + sin(25 * v + p.t * 1.3) + p.band * 3));
    heat = player_unit(heat * .87 + .35 * exp(-fissure * 15) +
                       .07 * sin(p.t * 2.8 - v * 17.0));
    RGB crust = lerp((RGB){19, 14, 30}, LAVAPAL[2], player_unit(heat * 1.4));
    return lerp(crust, player_palette(LAVAPAL, 8, heat), player_smooth((heat - .18) * 3));
}

static RGB player_waves(PlayerPixel p) {
    double swell = p.u * 19 + p.v * 34 - p.t * 5.2 +
                   sin(p.u * 11 - p.t * 1.3) * 2.1 + p.band * 2.4;
    double tip = pow(fmax(0, sin(swell)), 9);
    double caustic = .5 + .5 * sin(p.u * 32 - p.v * 24 + p.t * 2.1);
    RGB water = lerp((RGB){7, 21, 48}, (RGB){27, 115, 153}, .18 + .7 * p.band);
    water = lerp(water, (RGB){94, 183, 193}, caustic * .24);
    RGB foam = lerp((RGB){81, 161, 187}, (RGB){216, 245, 246}, .42 + (p.grain % 17) * .03);
    return lerp(water, foam, tip * (.38 + .6 * p.band));
}

static RGB player_city(PlayerPixel p) {
    int tower = p.x / 16, local = p.x % 16;
    uint32_t style = hash3((uint32_t)tower, (uint32_t)g_seed, 319);
    int column = tower * W_ / 16;
    double mass = player_band(column, H_ / 2, 3) / 7.0;
    double roof = .78 - mass * .39 - (style % 7) * .023;
    RGB c = lerp((RGB){8, 13, 33}, (RGB){44, 54, 89}, p.v * .9);
    if (p.grain % 593 < 2 && p.v < .54)
        c = lerp(c, (RGB){174, 194, 221}, .50);
    if (p.v >= roof && local < 13 + (int)(style % 3)) {
        bool edge = local == 0 || local == 12 + (int)(style % 3);
        c = lerp((RGB){8, 14, 29}, (RGB){39, 52, 70}, edge ? .94 : .21 + (style % 11) * .052);
        int floor_index = p.y / 7, window = local / 4;
        uint32_t lamp = hash3((uint32_t)tower, (uint32_t)(floor_index * 11 + window), 33);
        bool lit = lamp % 7 < 3 || (lamp % 11 == 0 && sin(p.t * .9 + lamp % 17) > .35);
        if (p.v > roof + .027 && local > 0 && local % 4 < 2 && p.y % 7 < 3 && lit) {
            RGB glass = lamp % 4 == 0 ? (RGB){112, 191, 201} : (RGB){245, 180, 104};
            c = lerp(c, glass, .60 + (lamp % 13) * .027);
        }
        if (p.v - roof < .009 && style % 4 == 0)
            c = lerp(c, (RGB){248, 125, 145}, .55 + .28 * sin(p.t * 3 + tower));
    }
    int rain_y = (p.y - (int)(p.t * 41)) % 104;
    if (rain_y < 0) rain_y += 104;
    uint32_t drops = hash3((uint32_t)(p.x + p.y / 6), (uint32_t)(rain_y / 8), 238);
    if (drops % 61 < 2 && rain_y % 8 < 4)
        c = lerp(c, (RGB){146, 188, 223}, .18);
    return c;
}

static RGB player_vinyl(PlayerPixel p) {
    double dx = (p.u - .5) * 1.78, dy = p.v - .5;
    double radius = hypot(dx, dy);
    if (radius > .464) return lerp((RGB){16, 19, 27}, (RGB){28, 33, 44}, p.band * .4);
    if (radius < .012) return (RGB){10, 13, 18};
    double angle = atan2(dy, dx);
    double glow = pow(fmax(0, cos(2 * angle - p.t * 1.62)), 12);
    if (radius < .111)
        return lerp((RGB){126, 46, 75}, (RGB){239, 187, 131},
                    player_smooth(.55 + .37 * sin(radius * 180) + glow * .23));
    double groove = .5 + .5 * cos(radius * 594 + p.band * 2.2);
    double sheen = .14 + .42 * groove + glow * (.3 + .35 * groove);
    return lerp((RGB){11, 14, 25}, (RGB){153, 166, 198}, sheen);
}

static RGB player_koi(PlayerPixel p) {
    double ripples = sin(38 * p.u + 19 * p.v + p.t * 2) * sin(11 * p.u - 27 * p.v - p.t);
    RGB c = player_palette(KOIPAL, 8, player_unit(.14 + .71 * p.band + ripples * .08));
    for (int j = 0; j < 7; j++) {
        uint32_t pad = hash3((uint32_t)j, (uint32_t)g_seed, 197);
        double dx = p.u - (.06 + (pad % 87) / 100.0);
        double dy = p.v - (.12 + ((pad >> 9) % 74) / 100.0);
        double radius = .013 + (pad % 7) * .0019;
        if (hypot(dx * 1.55, dy) < radius && !(dx > 0 && fabs(dy) < dx * .4))
            c = lerp((RGB){22, 67, 60}, (RGB){95, 143, 85}, player_unit(.65 - dx * 20));
    }
    for (int i = 0; i < 5; i++) {
        double x = player_fract(p.t * (.085 + .016 * i) + .27 * i);
        double y = .17 + .145 * i + .07 * sin(p.t * 1.4 + i * 2.7);
        double dx = p.u - x, dy = p.v - y;
        dy -= dx * .26 * cos(p.t * 1.4 + i * 2.7);
        double body = dx * dx / .00115 + dy * dy / .00028;
        double tail = fabs(dy + sin(p.t * 8 + i) * .010) * 2.4 + fabs(dx + .045);
        if (body <= 1 || tail < .018) {
            RGB scales = (i & 1) ? (RGB){242, 179, 88} : (RGB){234, 104, 74};
            return lerp(scales, (RGB){255, 236, 193}, player_unit(.78 + sin(dx * 140) * .72));
        }
        if (dx < -.025 && fabs(fabs(dy) - (-dx * .25)) < .004 && dx > -.11)
            c = lerp(c, (RGB){118, 183, 174}, .25);
    }
    return c;
}

static RGB player_torch(PlayerPixel p, RGB base, WfcModeId mode) {
    int ix = (int)(p.u * W_ * 8) % 8, iy = (int)(p.v * H_ * 8) % 8;
    if (mode == WFC_MODE_MAZE) {
        uint8_t pixels[8][8];
        art_maze(p.tile, pixels);
        bool wall = pixels[ix][iy] != 0;
        double wave = .5 + .5 * sin(p.u * 11 + p.v * 9 - p.t * 2.4);
        RGB wall_color = lerp((RGB){45, 67, 91}, (RGB){97, 146, 165}, wave);
        return wall ? scalec(wall_color, .93 + (p.grain % 11) * .011) :
            lerp((RGB){9, 18, 31}, (RGB){31, 56, 66}, wave * .74);
    }
    double flare = .48 + .32 * sin(p.u * 16 + p.t * 5 + p.v * 13) +
                   .12 * sin(p.t * 13 - p.v * 29);
    return lerp(scalec(base, .92 + flare * .32), (RGB){226, 130, 66},
                player_unit(flare) * .25 * (base.r / 255.0));
}

static RGB player_land(PlayerPixel p, RGB base) {
    double x = p.u * W_ - .5, y = p.v * H_ - .5;
    int bx = (int)floor(x), by = (int)floor(y);
    double blend_x = player_smooth(x - bx), blend_y = player_smooth(y - by);
    RGB colors[4];
    for (int i = 0; i < 4; i++) {
        int cx = bx + i % 2, cy = by + i / 2;
        cx = cx < 0 ? 0 : cx >= W_ ? W_ - 1 : cx;
        cy = cy < 0 ? 0 : cy >= H_ ? H_ - 1 : cy;
        uint64_t mask = dom_[IDX(cx, cy)];
        int tile = pc64(mask) == 1 ? __builtin_ctzll(mask) : p.tile;
        colors[i] = terrain_tint(biome_color(tile));
    }
    RGB land = lerp(lerp(colors[0], colors[1], blend_x),
                   lerp(colors[2], colors[3], blend_x), blend_y);
    double slope = player_interpolated_band(x - .45, y - .35, 0) -
                   player_interpolated_band(x + .45, y + .35, 0);
    double sun = .96 + slope * 1.35 + .08 * sin(p.t * 1.6 + p.u * 13 + p.v * 4);
    double contour = fabs(sin(p.band * 89));
    land = scalec(land, sun * (.95 + contour * .1 + (p.grain % 11) * .007));
    if (river_[IDX((int)(p.u * W_), (int)(p.v * H_))]) return lerp(land, base, .84);
    return land;
}

static RGB player_ice_or_paper(PlayerPixel p, RGB base, bool glacier) {
    int cx = (int)(p.u * W_), cy = (int)(p.v * H_);
    double u = player_fract(p.u * W_), v = player_fract(p.v * H_);
    if (glacier) {
        double curve = sin(p.u * 65 + p.v * 41 + sin(p.v * 23) * 2.8 + p.band * 3);
        double split = exp(-fabs(curve) * 34);
        RGB ice = lerp((RGB){19, 42, 81}, (RGB){153, 222, 230}, p.band);
        double glare = .5 + .5 * sin(p.t * 2.15 + 12 * p.u - 15 * p.v);
        ice = lerp(ice, (RGB){218, 250, 249}, glare * p.band * .31);
        ice = lerp(ice, (RGB){13, 30, 63}, split * .79);
        return lerp(ice, base, .26);
    }
    bool reverse = hash3((uint32_t)cx, (uint32_t)cy, (uint32_t)g_seed) & 1;
    double crease = (reverse ? 1 - u : u) - v;
    static const RGB paper[] = {{81, 82, 125}, {119, 129, 171}, {231, 164, 167},
                                {240, 187, 145}, {255, 239, 206}};
    RGB c = player_palette(paper, 5, p.band);
    double light = .18 * sin(p.t * 2 + p.u * 5 + p.v * 11);
    double edge = exp(-fabs(crease) * 90);
    double raised = crease > 0 ? .88 + light * .5 : 1.12 + light;
    return lerp(scalec(c, raised), (RGB){255, 241, 224}, edge * .56);
}

static RGB player_network(PlayerPixel p, RGB base, WfcModeId mode) {
    double u = player_fract(p.u * W_), v = player_fract(p.v * H_);
    int ix = (int)(u * 8), iy = (int)(v * 8);
    const Tile *tile = &tiles_[p.tile];
    bool east_west = v >= .28 && v <= .72 && (u < .5 ? tile->e[3] : tile->e[1]);
    bool north_south = u >= .28 && u <= .72 && (v < .5 ? tile->e[0] : tile->e[2]);
    double across = east_west ? fabs(v - .5) : fabs(u - .5);
    double along = east_west ? u : v;
    double run = player_fract(p.u * 5.1 + p.v * 3.4 - p.t * .79);
    double spark = exp(-fabs(run - .52) * 24);
    if (mode == WFC_MODE_RAIL) {
        RGB ground = lerp((RGB){13, 23, 32}, (RGB){39, 38, 43}, (p.grain % 23) / 28.0);
        if (!east_west && !north_south) return ground;
        if (fabs(across - .136) < .053)
            return lerp((RGB){150, 127, 103}, (RGB){249, 207, 143}, spark * .92);
        if (player_fract(along * 3) < .38) return (RGB){81, 68, 62};
        return lerp((RGB){28, 28, 37}, (RGB){251, 235, 185}, spark * .8);
    }
    if (mode == WFC_MODE_STREETS) {
        double streetlight = .5 + .5 * sin(p.u * 17 + p.v * 15 - p.t * 2.4);
        if (!east_west && !north_south) {
            double courtyard = .32 + .48 * sin(u * 2.8 + v * 3.1) +
                               (p.grain % 41) * .006;
            RGB stone = lerp((RGB){15, 23, 36}, (RGB){84, 90, 73}, player_unit(courtyard));
            return lerp(stone, (RGB){149, 113, 79}, streetlight * .28);
        }
        if (across < .080 && spark > .59)
            return lerp((RGB){224, 91, 57}, (RGB){240, 240, 166}, across * 10);
        if (across < .063 && player_fract(along * 2) < .43) return (RGB){171, 143, 87};
        RGB pavement = across > .165 ? (RGB){100, 109, 118} : (RGB){44, 60, 70};
        return lerp(pavement, (RGB){189, 155, 92}, streetlight * .26 + spark * .22);
    }
    if (mode == WFC_MODE_DELTA) {
        RGB land = lerp((RGB){30, 54, 48}, (RGB){110, 100, 65}, (p.grain % 17) * .036);
        if (!east_west && !north_south) return land;
        double tide = sin(along * 26 - p.t * 5 + across * 19) * .15;
        return across > .173 ? lerp(land, (RGB){98, 157, 148}, .44) :
            lerp((RGB){17, 74, 87}, (RGB){126, 232, 209}, player_unit(.45 + tide + spark * .35));
    }
    if (mode == WFC_MODE_LOOM) {
        if (!east_west && !north_south) return (RGB){31, 19, 30};
        unsigned crossing = ((unsigned)(p.u * W_) + (unsigned)(p.v * H_)) & 1u;
        bool warp = north_south && (!east_west || crossing);
        RGB thread = warp ? (RGB){209, 160, 91} : (RGB){158, 84, 108};
        double fibers = .57 + .3 * (1 - across * 3) + (p.grain % 13) * .012;
        return lerp(scalec(thread, fibers), (RGB){254, 228, 196}, spark * .24);
    }
    bool pixels[8][8];
    if (mode == WFC_MODE_TRUCHET) art_truchet(p.tile, pixels);
    else art_circuit(p.tile, pixels);
    if (!pixels[ix][iy]) {
        double grid = (ix == 0 || iy == 0) ? .22 : .06;
        if (mode == WFC_MODE_MYCELIUM && p.grain % 67 < 4)
            return lerp((RGB){20, 25, 27}, (RGB){159, 119, 80}, .2 + spark * .44);
        return lerp(base, (RGB){36, 57, 76}, grid);
    }
    if (mode == WFC_MODE_NEURONS) {
        double node = exp(-hypot(u - .5, v - .5) * 13);
        return lerp(scalec(base, .96 + node * .53), (RGB){239, 172, 255}, spark * .52 + node * .28);
    }
    if (mode == WFC_MODE_PIPES) {
        double pressure = .58 + .20 * sin(run * 6.283185307179586);
        return lerp(scalec(base, pressure), (RGB){214, 251, 255}, spark * .95);
    }
    RGB glow = mode == WFC_MODE_MYCELIUM ? (RGB){241, 193, 121} : (RGB){228, 245, 250};
    return lerp(scalec(base, 1.12), glow, spark * .82);
}

static RGB player_atmosphere(PlayerPixel p, RGB base, WfcModeId mode) {
    double wave = .5 + .5 * sin(6.2 * p.u + 7.3 * p.v - p.t * 2.1 + p.band * 2.8);
    double sheen = player_smooth(wave);
    RGB tint = (RGB){205, 223, 233};
    double gain = .14;
    switch (mode) {
    case WFC_MODE_SAKURA:
    case WFC_MODE_LANTERN:
        tint = mode == WFC_MODE_SAKURA ? (RGB){244, 161, 194} : (RGB){232, 150, 91};
        if (((p.x + (int)(p.t * 14)) / 2 + p.y * 3) % 57 == 0 && p.grain % 17 < 3)
            base = lerp(base, tint, .58);
        gain = .23;
        break;
    case WFC_MODE_GLACIER:
    case WFC_MODE_MARBLE:
    case WFC_MODE_GEODE:
        tint = (RGB){196, 232, 255};
        if (p.grain % 127 < 2 && sheen > .85)
            base = lerp(base, tint, (sheen - .85) * 4);
        gain = .20;
        break;
    case WFC_MODE_SOLAR:
    case WFC_MODE_CINDER:
    case WFC_MODE_CANYON:
    case WFC_MODE_DUNES:
        tint = (RGB){251, 171, 104};
        gain = .21;
        break;
    case WFC_MODE_ORIGAMI:
    case WFC_MODE_MONDRIAN:
        tint = (RGB){249, 232, 199};
        gain = .12;
        break;
    default:
        break;
    }
    double chroma = (base.r + base.g + base.b) / 765.0;
    RGB lit = scalec(base, .93 + sheen * (.18 + gain));
    return lerp(lit, tint, gain * sheen * chroma * .27);
}

static RGB player_pixel(int x, int y, int width, int height, double time) {
    WfcModeId mode = mode_id();
    double u = (x + 0.5) / width, v = (y + 0.5) / height;
    double sx = u * W_, sy = v * H_;
    int cx = (int)sx, cy = (int)sy;
    uint64_t domain = dom_[IDX(cx, cy)];
    uint32_t grain = hash3((uint32_t)x, (uint32_t)y, (uint32_t)g_seed);
    if (pc64(domain) != 1) {
        double flicker = (grain % 19) / 190.0;
        double edge = player_unit((1 - (double)pc64(domain) / (ntiles_ ? ntiles_ : 1)) * .27);
        return lerp((RGB){9, 15, 28}, (RGB){45, 70, 89}, edge + flicker);
    }

    PlayerPixel p = { .u = u, .v = v, .t = time, .band = 0, .x = x, .y = y,
                      .tile = __builtin_ctzll(domain), .grain = grain };
    int band = tiles_[p.tile].e[0] >> 4;
    p.band = player_interpolated_band(sx - .5, sy - .5, band);
    if (mode == WFC_MODE_AURORA) return player_aurora(p);
    if (mode == WFC_MODE_GALAXY) return player_galaxy(p);
    if (mode == WFC_MODE_MATRIX) return player_matrix(p);
    if (mode == WFC_MODE_FIRE || mode == WFC_MODE_LAVA) return player_heat(p, mode == WFC_MODE_FIRE);
    if (mode == WFC_MODE_KOI) return player_koi(p);
    if (mode == WFC_MODE_WAVES) return player_waves(p);
    if (mode == WFC_MODE_CITY) return player_city(p);
    if (mode == WFC_MODE_VINYL) return player_vinyl(p);
    int art = mode == WFC_MODE_TERRAIN ? 16 : 8;
    RGB base = img_px(cx, cy, (int)((sx - cx) * art), (int)((sy - cy) * art), art);
    if (mode == WFC_MODE_TERRAIN) return player_land(p, base);
    if (mode == WFC_MODE_GLACIER || mode == WFC_MODE_ORIGAMI)
        return player_ice_or_paper(p, base, mode == WFC_MODE_GLACIER);
    if (mode == WFC_MODE_MAZE || mode == WFC_MODE_DUNGEON) return player_torch(p, base, mode);
    if (mode_spec()->group == MG_CONNECTOR) return player_network(p, base, mode);
    return player_atmosphere(p, base, mode);
}

/* Quantize each sheet independently, so dark scenes retain their own
 * shadow colors instead of sharing a fixed palette with brighter worlds. */
enum { PLAYER_COLOR_BITS = 5, PLAYER_BUCKETS = 1 << (3 * PLAYER_COLOR_BITS),
       PLAYER_PALETTE = 256 };

typedef struct {
    uint32_t population, r, g, b;
    unsigned code;
} PlayerColor;

typedef struct {
    size_t first, past;
    uint64_t score;
    unsigned axis;
} PlayerColorBox;

static unsigned player_color_code(const uint8_t *rgb) {
    return (unsigned)(rgb[0] >> 3) << 10 |
           (unsigned)(rgb[1] >> 3) << 5 | (unsigned)(rgb[2] >> 3);
}

static unsigned player_channel(unsigned code, unsigned axis) {
    return (code >> (axis * PLAYER_COLOR_BITS)) & 31u;
}

static int player_sort_blue(const void *lhs, const void *rhs) {
    const PlayerColor *a = lhs, *b = rhs;
    int diff = (int)player_channel(a->code, 0) - (int)player_channel(b->code, 0);
    return diff ? diff : (int)a->code - (int)b->code;
}

static int player_sort_green(const void *lhs, const void *rhs) {
    const PlayerColor *a = lhs, *b = rhs;
    int diff = (int)player_channel(a->code, 1) - (int)player_channel(b->code, 1);
    return diff ? diff : (int)a->code - (int)b->code;
}

static int player_sort_red(const void *lhs, const void *rhs) {
    const PlayerColor *a = lhs, *b = rhs;
    return (int)a->code - (int)b->code;
}

static PlayerColorBox player_color_box(PlayerColor *colors, size_t first, size_t past) {
    unsigned min[3] = {31, 31, 31}, max[3] = {0, 0, 0}, axis = 0;
    uint32_t area = 0;
    for (size_t i = first; i < past; i++) {
        area += colors[i].population;
        for (unsigned j = 0; j < 3; j++) {
            unsigned channel = player_channel(colors[i].code, j);
            if (channel < min[j]) min[j] = channel;
            if (channel > max[j]) max[j] = channel;
        }
    }
    for (unsigned j = 1; j < 3; j++)
        if (max[j] - min[j] > max[axis] - min[axis]) axis = j;
    return (PlayerColorBox){first, past, (uint64_t)area * (max[axis] - min[axis]), axis};
}

static bool player_write_png(const char *path, const uint8_t *pixels, int w, int h) {
    PlayerColor *colors = calloc(PLAYER_BUCKETS, sizeof *colors);
    uint8_t *lookup = malloc(PLAYER_BUCKETS);
    size_t stride = (size_t)w + 1, size = stride * h;
    uint8_t *raw = malloc(size);
    uLongf compressed_size = compressBound((uLong)size);
    uint8_t *compressed = malloc(compressed_size);
    if (!colors || !lookup || !raw || !compressed) {
        free(colors); free(lookup); free(raw); free(compressed);
        return false;
    }

    for (size_t i = 0; i < (size_t)w * h; i++) {
        const uint8_t *pixel = pixels + i * 3;
        PlayerColor *color = &colors[player_color_code(pixel)];
        color->population++;
        color->r += pixel[0]; color->g += pixel[1]; color->b += pixel[2];
    }
    size_t used = 0;
    for (unsigned code = 0; code < PLAYER_BUCKETS; code++)
        if (colors[code].population) {
            colors[used] = colors[code];
            colors[used++].code = code;
        }

    PlayerColorBox boxes[PLAYER_PALETTE] = {player_color_box(colors, 0, used)};
    int count = 1;
    int (*sorters[])(const void *, const void *) = {
        player_sort_blue, player_sort_green, player_sort_red
    };
    while (count < PLAYER_PALETTE) {
        int selected = 0;
        for (int i = 1; i < count; i++)
            if (boxes[i].score > boxes[selected].score) selected = i;
        PlayerColorBox box = boxes[selected];
        if (!box.score || box.past - box.first < 2) break;
        qsort(colors + box.first, box.past - box.first, sizeof *colors, sorters[box.axis]);
        uint32_t total = 0, left = 0;
        for (size_t i = box.first; i < box.past; i++) total += colors[i].population;
        size_t split = box.first;
        do { left += colors[split++].population; }
        while (split < box.past - 1 && left < total / 2);
        boxes[selected] = player_color_box(colors, box.first, split);
        boxes[count++] = player_color_box(colors, split, box.past);
    }

    uint8_t palette[PLAYER_PALETTE * 3];
    for (int i = 0; i < count; i++) {
        PlayerColorBox box = boxes[i];
        uint32_t total = 0, r = 0, g = 0, b = 0;
        for (size_t j = box.first; j < box.past; j++) {
            PlayerColor color = colors[j];
            total += color.population;
            r += color.r; g += color.g; b += color.b;
            lookup[color.code] = (uint8_t)i;
        }
        palette[3 * i] = (uint8_t)(r / total);
        palette[3 * i + 1] = (uint8_t)(g / total);
        palette[3 * i + 2] = (uint8_t)(b / total);
    }
    for (int y = 0; y < h; y++) {
        uint8_t *row = raw + y * stride;
        row[0] = 0;
        for (int x = 0; x < w; x++)
            row[x + 1] = lookup[player_color_code(pixels + 3 * ((size_t)y * w + x))];
    }
    free(colors);
    free(lookup);
    bool ok = compress2(compressed, &compressed_size, raw, (uLong)size, 6) == Z_OK;
    free(raw);
    if (ok) {
        png_crc_init();
        Buf png;
        buf_init(&png);
        buf_put(&png, "\x89PNG\r\n\x1a\n", 8);
        uint8_t header[13] = {
            0, 0, (uint8_t)(w >> 8), (uint8_t)w, 0, 0, (uint8_t)(h >> 8), (uint8_t)h,
            8, 3, 0, 0, 0
        };
        png_chunk_buf(&png, "IHDR", header, sizeof header);
        png_chunk_buf(&png, "PLTE", palette, (uint32_t)(3 * count));
        png_chunk_buf(&png, "IDAT", compressed, (uint32_t)compressed_size);
        png_chunk_buf(&png, "IEND", NULL, 0);
        char temp[WFC_ARTIFACT_TEMP_CAP];
        FILE *file = wfc_artifact_open(path, temp, sizeof temp);
        ok = false;
        if (file && fwrite(png.b, 1, png.n, file) == png.n)
            ok = wfc_artifact_commit(file, temp, path);
        else if (file)
            wfc_artifact_abort(file, temp);
        buf_free(&png);
    }
    free(compressed);
    return ok;
}
#endif
