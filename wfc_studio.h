#ifndef WFC_STUDIO_H
#define WFC_STUDIO_H

/* Interactive tools share the active world's grammar and renderer. */
static bool studio_available(void) {
    return dom_ && g_nworlds == 1 && !g_inf && !g_thermo;
}

static bool studio_valid_cell(int x, int y) {
    return x >= 0 && x < W_ && y >= 0 && y < H_;
}

static bool studio_in_region(int x, int y) {
    if (!studio_valid_cell(g_selection_x, g_selection_y) ||
        !studio_valid_cell(g_selection_end_x, g_selection_end_y)) return false;
    return x >= (g_selection_x < g_selection_end_x ? g_selection_x : g_selection_end_x) &&
           x <= (g_selection_x > g_selection_end_x ? g_selection_x : g_selection_end_x) &&
           y >= (g_selection_y < g_selection_end_y ? g_selection_y : g_selection_end_y) &&
           y <= (g_selection_y > g_selection_end_y ? g_selection_y : g_selection_end_y);
}

typedef enum { REGION_REGENERATE, REGION_PAINT, REGION_ROUTE } RegionEdit;

static uint64_t studio_route_mask(int direction) {
    uint64_t mask = 0;
    for (int tile = 0; tile < ntiles_; tile++)
        if (tiles_[tile].e[direction] == 1) mask |= UINT64_C(1) << tile;
    return mask;
}

static void studio_route_constraints(uint64_t *draft, int attempt, uint8_t *route) {
    const int dx[] = {0, 1, 0, -1}, dy[] = {-1, 0, 1, 0};
    int x = g_selection_x, y = g_selection_y;
    int tx = g_selection_end_x, ty = g_selection_end_y;
    bool horizontal_first = attempt % 2 == 0;
    while (x != tx || y != ty) {
        int direction = x != tx && (horizontal_first || y == ty) ?
                        (tx > x ? 1 : 3) : (ty > y ? 2 : 0);
        int here = IDX(x, y);
        x += dx[direction];
        y += dy[direction];
        int next = IDX(x, y);
        draft[here] &= studio_route_mask(direction);
        draft[next] &= studio_route_mask(OPPOSITE(direction));
        route[here] = route[next] = 1;
    }
}

static bool studio_region(RegionEdit edit) {
    if (!studio_available() || hist_pos_ >= 0 || g_decided != W_ * H_ ||
        !studio_valid_cell(g_selection_end_x, g_selection_end_y)) return false;
    bool force_tile = edit == REGION_PAINT;
    if (force_tile && (!g_brush_enabled || g_brush_tile < 0 || g_brush_tile >= ntiles_)) return false;
    if (edit == REGION_ROUTE &&
        !(mode_is(WFC_MODE_RAIL) || mode_is(WFC_MODE_STREETS) ||
          mode_is(WFC_MODE_CIRCUIT) || mode_is(WFC_MODE_PIPES))) return false;
    if (edit == REGION_ROUTE && g_selection_x == g_selection_end_x &&
        g_selection_y == g_selection_end_y) return false;
    int area = (abs(g_selection_x - g_selection_end_x) + 1) *
               (abs(g_selection_y - g_selection_end_y) + 1);
    if (area > 1024) return false;
    size_t cells = (size_t)W_ * H_;
    uint64_t *original = dom_;
    uint64_t *draft = malloc(cells * sizeof *draft);
    uint8_t *route = edit == REGION_ROUTE ? calloc(cells, 1) : NULL;
    if (!draft || (edit == REGION_ROUTE && !route)) {
        free(draft); free(route);
        return false;
    }
    uint64_t rng = rs_;
    int decided = g_decided;
    bool changed = false;
    int retry_count = force_tile ? 1 : 8;
    for (int attempt = 0; attempt < retry_count && !changed; attempt++) {
        memcpy(draft, original, cells * sizeof *draft);
        dom_ = draft;
        bool valid = true;
        for (int i = 0; i < W_ * H_; i++) {
            if (!studio_in_region(i % W_, i / W_) || studio_pin_[i]) continue;
            draft[i] = grid_cell_mask(i % W_, i / W_);
            if (force_tile) draft[i] &= UINT64_C(1) << g_brush_tile;
        }
        if (route) {
            memset(route, 0, cells);
            studio_route_constraints(draft, attempt, route);
        }
        // Restrict new domains using every fixed boundary and pinned cell.
        for (int i = 0; valid && i < W_ * H_; i++) valid = propagate_from(i);
        if (valid) {
            int result;
            do { result = wfc_step(); } while (result == 0);
            changed = result == 1 && (route || memcmp(original, draft, cells * sizeof *draft) != 0);
        }
        dom_ = original;
    }
    if (changed && undo_push()) {
        memcpy(original, draft, cells * sizeof *draft);
        if (route)
            for (size_t i = 0; i < cells; i++)
                if (route[i]) {
                    studio_pin_[i] = 1;
                    studio_tile_[i] = (uint8_t)__builtin_ctzll(dom_[i]);
                }
        studio_restore_derived();
        hist_push();
    } else {
        changed = false;
        rs_ = rng;
        g_decided = decided;
    }
    free(draft); free(route);
    return changed;
}

static bool studio_protect_region(void) {
    if (!studio_available() || hist_pos_ >= 0 || g_decided != W_ * H_ ||
        !studio_valid_cell(g_selection_end_x, g_selection_end_y)) return false;
    if (!undo_push()) return false;
    for (int i = 0; i < W_ * H_; i++) {
        if (!studio_in_region(i % W_, i / W_)) continue;
        studio_pin_[i] = 1;
        studio_tile_[i] = (uint8_t)__builtin_ctzll(dom_[i]);
    }
    studio_restore_derived();
    return true;
}

static void studio_select_corner(void) {
    if (!studio_valid_cell(g_hover_x, g_hover_y)) {
        set_note("point at a canvas cell first");
        return;
    }
    if (g_selection_x < 0 || g_selection_end_x >= 0) {
        g_selection_x = g_hover_x; g_selection_y = g_hover_y;
        g_selection_end_x = g_selection_end_y = -1;
        set_note("first corner marked; point at the other corner and press G");
    } else {
        g_selection_end_x = g_hover_x; g_selection_end_y = g_hover_y;
        set_note("region selected (J regenerate, M protect, A brush, N route)");
    }
}

static void studio_line(int row, int col, int width, const char *line) {
    if (row < 1 || row > g_terminal_rows || width <= 0 || col < 1 ||
        col + width - 1 > g_terminal_cols) return;
    char out[256];
    if (width > 224) width = 224;
    snprintf(out, sizeof out, "\x1b[%d;%dH%-*.*s", row, col, width, width, line);
    fb_puts(out);
}

static void studio_panel(int vw, int vh, int cw, int ch) {
    g_studio_canvas_width = vw * cw;
    g_studio_canvas_height = vh * ch;
    fb_bg((RGB){16, 20, 32});
    fb_fg((RGB){190, 218, 240});
    int width = g_terminal_cols, col = vw * cw + 2;
    if (g_picker && width - col >= 29) {
        int hits[NMODES], count = picker_collect(hits, NMODES);
        int visible = g_terminal_rows - 6;
        if (visible < 1) visible = 1;
        int first = g_picker_sel >= visible ? g_picker_sel - visible + 1 : 0;
        char line[128];
        studio_line(1, col, 29, "PICK A WORLD");
        snprintf(line, sizeof line, "Search: %s", g_picker_query);
        studio_line(2, col, 29, line);
        for (int i = 0; i < visible; i++) {
            int index = first + i;
            if (index < count)
                snprintf(line, sizeof line, "%c %s", index == g_picker_sel ? '>' : ' ',
                         MODESPEC[hits[index]].name);
            else snprintf(line, sizeof line, "%s", i == 0 ? "No matching worlds" : "");
            studio_line(i + 4, col, 29, line);
        }
        studio_line(g_terminal_rows - 1, col, 29, "Enter open  F star  Esc close");
        fb_puts("\x1b[0m");
        return;
    }
    if (width > 1) {
        studio_line(vh * ch + 2, 1, width - 1,
                    "/ Library  E Variants  K Director  S Save  O Share  ? Help");
        char timeline[120], progress[33];
        int pos = g_replay_pos < 0 ? g_replay_len : g_replay_pos + 1;
        for (int i = 0; i < 32; i++)
            progress[i] = g_replay_len && i * g_replay_len < pos * 32 ? '=' : '-';
        progress[32] = 0;
        snprintf(timeline, sizeof timeline, "Collapse [%s] %d/%d  Left/Right to scrub",
                 progress, pos, g_replay_len);
        studio_line(vh * ch + 3, 1, width - 1, timeline);
        if (now_ms() < g_note_until)
            studio_line(vh * ch + 4, 1, width - 1, g_note);
        else
            studio_line(vh * ch + 4, 1, width - 1, "Shift+arrows pan the canvas");
    }
    if (width - col >= 29) {
        char line[80];
        studio_line(1, col, 29, "WFC STUDIO / INSPECTOR");
        studio_line(3, col, 29, mode_name());
        snprintf(line, sizeof line, "Seed %llu", (unsigned long long)g_seed);
        studio_line(4, col, 29, line);
        if (studio_valid_cell(g_hover_x, g_hover_y)) {
            int cell = IDX(g_hover_x, g_hover_y);
            snprintf(line, sizeof line, "Cell %d,%d / %d options%s",
                     g_hover_x, g_hover_y, pc64(dom_[cell]), studio_pin_[cell] ? " / PIN" : "");
        } else snprintf(line, sizeof line, "Point at a cell to inspect");
        studio_line(6, col, 29, line);
        if (g_selection_end_x >= 0)
            snprintf(line, sizeof line, "Region %d,%d to %d,%d", g_selection_x,
                     g_selection_y, g_selection_end_x, g_selection_end_y);
        else snprintf(line, sizeof line, "G marks selection corners");
        studio_line(8, col, 29, line);
        studio_line(9, col, 29, "J regen  M protect  N route");
        studio_line(10, col, 29, "A apply brush  P pin cell");
        studio_line(11, col, 29, "u undo  U redo  C checkpoint");
        studio_line(13, col, 29, "B sessions  / world library");
        if (now_ms() < g_note_until) studio_line(15, col, 29, g_note);
    }
    fb_puts("\x1b[0m");
}

static const char *const evolution_focus_names[] = {"overall", "topology", "diversity"};
static uint64_t g_branch_parents[12];

static bool evolution_select_candidate(int candidate) {
    if (candidate < 0 || candidate >= g_evolution_n ||
        g_evolution_scores[candidate] < 0 || !g_evolution_maps[candidate] ||
        g_evolution_cells != (size_t)W_ * H_) return false;
    g_seed = g_evolution_seeds[candidate];
    rs_ = g_seed ^ UINT64_C(0xD1B54A32D192ED03);
    memcpy(dom_, g_evolution_maps[candidate], g_evolution_cells * sizeof *dom_);
    macro_build();
    studio_restore_derived();
    hist_clear();
    hist_push();
    undo_len_ = redo_len_ = undo_pos_ = 0;
    return true;
}

static void render_evolution_lab(void) {
    char line[128];
    fb_reset();
    fb_puts("\x1b[H\x1b[2J");
    fb_fg((RGB){255, 210, 130});
    fb_puts("EVOLUTION LAB");
    snprintf(line, sizeof line, "Parent %llu   Depth %d   Rank by %s",
             (unsigned long long)g_evolution_parent, g_branch_depth,
             evolution_focus_names[g_evolution_focus]);
    studio_line(2, 1, g_terminal_cols - 1, line);
    int columns = g_terminal_cols >= 62 ? 2 : 1;
    for (int i = 0; i < g_evolution_n; i++) {
        int row = 4 + i / columns * 7, col = 1 + i % columns * 30;
        if (row + 5 > g_terminal_rows - 2) break;
        if (g_evolution_scores[i] >= 0)
            snprintf(line, sizeof line, "%c %d  %.3f  %llu", i == g_evolution_selected ? '>' : ' ',
                     i + 1, g_evolution_scores[i], (unsigned long long)g_evolution_seeds[i]);
        else snprintf(line, sizeof line, "%c %d  No compatible solution",
                      i == g_evolution_selected ? '>' : ' ', i + 1);
        studio_line(row, col, 29, line);
        if (g_evolution_scores[i] < 0 || !g_evolution_maps[i]) continue;
        for (int y = 0; y < EVOLUTION_PREVIEW_H; y++) {
            snprintf(line, sizeof line, "\x1b[%d;%dH", row + 1 + y, col + 2);
            fb_puts(line);
            for (int x = 0; x < EVOLUTION_PREVIEW_W; x++) {
                const unsigned char *c = g_evolution_preview[i][y][x];
                fb_bg((RGB){c[0], c[1], c[2]});
                fb_puts("  ");
            }
            fb_puts("\x1b[0m");
        }
    }
    studio_line(g_terminal_rows - 1, 1, g_terminal_cols - 1,
                "Arrows select  Enter keep  f fork  b parent  r rerank  E return  q quit");
    fb_puts("\x1b[0m");
    frame_begin();
    fwrite(fb_, 1, fblen_, stdout);
    frame_end();
}

static void evolution_key(int key, unsigned char c) {
    if (key == KEY_LEFT || key == KEY_RIGHT || key == KEY_UP || key == KEY_DOWN) {
        int step = key == KEY_LEFT ? -1 : key == KEY_RIGHT ? 1 :
                   (key == KEY_UP ? -1 : 1) * (g_terminal_cols >= 62 ? 2 : 1);
        g_evolution_selected = (g_evolution_selected + step + g_evolution_n) % g_evolution_n;
    } else if (c >= '1' && c < '1' + g_evolution_n) {
        g_evolution_selected = c - '1';
    } else if (c == '\r' || c == '\n') {
        if (!evolution_select_candidate(g_evolution_selected)) return;
        g_evolve_view = false;
        g_paused = true;
        set_note("kept variant %llu", (unsigned long long)g_seed);
    } else if (c == 'f' && g_branch_depth < (int)(sizeof g_branch_parents / sizeof *g_branch_parents)) {
        uint64_t parent = g_evolution_parent;
        if (evolution_select_candidate(g_evolution_selected)) {
            g_branch_parents[g_branch_depth++] = parent;
            if (!evolution_run(g_evolution_n)) g_branch_depth--;
        }
    } else if (c == 'b' && g_branch_depth > 0) {
        g_seed = g_branch_parents[--g_branch_depth];
        evolution_run(g_evolution_n);
    } else if (c == 'r') {
        g_evolution_focus = (g_evolution_focus + 1) % 3;
        g_seed = g_evolution_parent;
        evolution_run(g_evolution_n);
    }
}

static bool export_replay(const char *path) {
    if (!dom_ || !*path) return false;
    char temp[WFC_ARTIFACT_TEMP_CAP];
    FILE *out = wfc_artifact_open(path, temp, sizeof temp);
    if (!out) return false;
    fprintf(out, "<!doctype html><html lang='en'><meta charset='utf-8'>"
            "<meta name='viewport' content='width=device-width,initial-scale=1'>"
            "<title>%s — WFC Replay</title><style>"
            "body{margin:3rem auto;padding:0 1rem;max-width:72rem;color:#e9efff;background:#111522;"
            "font:16px system-ui}h1{margin-bottom:.3em}p{color:#b3c1de}"
            "img{display:block;width:100%%;margin:1.5rem 0;background:#070910;image-rendering:pixelated}"
            "input{width:min(60vw,36rem);vertical-align:middle}button{padding:.55em 1em}</style>"
            "<h1>%s</h1><p>Seed %llu · %d × %d cells</p>"
            "<img id='frame' alt='Procedural collapse preview'>"
            "<button id='play' type='button'>Play</button> "
            "<label>Collapse <input id='seek' type='range' min='0' value='0'></label> "
            "<output id='count' for='seek'></output><script>const frames=[",
            mode_name(), mode_name(), (unsigned long long)g_seed, W_, H_);
    int frames = project_history_count((size_t)W_ * H_);
    int w = W_ * 3 < 256 ? W_ * 3 : 256;
    int h = H_ * 3 < 160 ? H_ * 3 : 160;
    uint8_t *rgb = malloc((size_t)w * h * 3);
    bool ok = rgb != NULL;
    uint64_t *shown = dom_;
    uint64_t *live = hist_live_ ? hist_live_ : shown;
    bool frozen = g_clock_frozen;
    double clock = g_clock_frozen_ms;
    clock_freeze_for_export();
    for (int f = 0; ok && f <= frames; f++) {
        if (f < frames) dom_ = hist_bufs_[hist_len_ - frames + f];
        else dom_ = live;
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++) {
                int sx = x * W_, sy = y * H_;
                RGB c = img_px(sx / w, sy / h, sx % w * 8 / w, sy % h * 8 / h, 8);
                size_t offset = ((size_t)y * w + x) * 3;
                rgb[offset] = c.r; rgb[offset + 1] = c.g; rgb[offset + 2] = c.b;
            }
        Buf png = png_bytes(rgb, w, h), encoded;
        buf_init(&encoded);
        b64_append(&encoded, png.b, png.n);
        ok = fputs(f ? ",'": "'", out) != EOF &&
             fwrite(encoded.b, 1, encoded.n, out) == encoded.n && fputc(39, out) != EOF;
        buf_free(&encoded);
        buf_free(&png);
    }
    dom_ = shown;
    g_clock_frozen = frozen;
    g_clock_frozen_ms = clock;
    free(rgb);
    if (ok) ok = fputs("];const seek=document.querySelector('#seek'),frame=document.querySelector('#frame'),"
        "play=document.querySelector('#play'),count=document.querySelector('#count');let timer;"
        "seek.max=frames.length-1;function draw(){frame.src='data:image/png;base64,'+frames[seek.value];"
        "count.value=(Number(seek.value)+1)+' / '+frames.length;}"
        "function stop(){clearInterval(timer);timer=undefined;play.textContent='Play';}"
        "seek.oninput=()=>{stop();draw();};play.disabled=frames.length<2;"
        "play.onclick=()=>{if(timer){stop();return;}play.textContent='Pause';"
        "timer=setInterval(()=>{seek.value=(Number(seek.value)+1)%frames.length;draw();},125);};"
        "draw();</script></html>", out) != EOF && !ferror(out);
    if (ok) return wfc_artifact_commit(out, temp, path);
    wfc_artifact_abort(out, temp);
    return false;
}

static bool g_director_editor, g_director_preview;
static int g_director_slot;
static double g_director_started;
static DirectorKey g_director_before_preview;
static int g_director_before_x, g_director_before_y;

static void director_apply(DirectorKey key) {
    g_vx = (int)((key.x * (unsigned)W_ + 999) / 1000) % W_;
    g_vy = (int)((key.y * (unsigned)H_ + 999) / 1000) % H_;
    g_theme = (int)key.theme;
    BIOMES = BIOMES_SEASONAL[g_theme >= 4 ? g_theme - 4 : 0];
    studio_apply_look(key.flags);
    full_repaint_ = true;
}

static DirectorKey director_at(double phase) {
    double position = phase * DIRECTOR_KEYS;
    int before = (int)position, after = (before + 1) % DIRECTOR_KEYS;
    int distance = 0, next_distance = 1;
    while (!(g_director_key_mask & (1u << before))) {
        before = (before + DIRECTOR_KEYS - 1) % DIRECTOR_KEYS;
        distance++;
    }
    while (!(g_director_key_mask & (1u << after))) {
        after = (after + 1) % DIRECTOR_KEYS;
        next_distance++;
    }
    DirectorKey left = g_director_keys[before], right = g_director_keys[after];
    double mix = (position - (int)position + distance) / (distance + next_distance);
    left.x = (uint32_t)(left.x * (1.0 - mix) + right.x * mix + 0.5);
    left.y = (uint32_t)(left.y * (1.0 - mix) + right.y * mix + 0.5);
    return left;
}

static bool director_export(const char *path) {
    if (!g_director_key_mask || g_gif_on || g_nframes ||
        (uint64_t)W_ * H_ * 256 * g_director_duration * 10 > 96u * 1024u * 1024u) return false;
    DirectorKey look = director_capture_look();
    int vx = g_vx, vy = g_vy;
    bool frozen = g_clock_frozen;
    double clock = g_clock_frozen_ms;
    int frames = (int)g_director_duration * 10;
    g_gif_camera = true;
    g_gif_delay_cs = 10;
    for (int frame = 0; frame < frames; frame++) {
        director_apply(director_at((double)frame / frames));
        g_clock_frozen = true;
        g_clock_frozen_ms = frame * 100.0;
        capture_frame();
    }
    bool ok = write_gif(path);
    frames_clear();
    g_gif_camera = false;
    g_gif_delay_cs = 40;
    g_clock_frozen = frozen;
    g_clock_frozen_ms = clock;
    director_apply(look);
    g_vx = vx;
    g_vy = vy;
    return ok;
}

static void director_stop_preview(void) {
    if (!g_director_preview) return;
    g_director_preview = false;
    director_apply(g_director_before_preview);
    g_vx = g_director_before_x;
    g_vy = g_director_before_y;
    ambient_update();
}

static void director_editor_draw(long steps, int attempts) {
    bool frozen = g_clock_frozen;
    double clock = g_clock_frozen_ms;
    if (g_director_preview) {
        double phase = fmod((wfc_platform_now_ms() - g_director_started) /
                            (g_director_duration * 1000), 1.0);
        director_apply(director_at(phase < 0 ? 0 : phase));
        ambient_update();
        g_clock_frozen = true;
        g_clock_frozen_ms = (int)(phase * g_director_duration * 10) * 100.0;
    }
    render_frame(steps, attempts, 1.0);
    g_clock_frozen = frozen;
    g_clock_frozen_ms = clock;
    char slots[DIRECTOR_KEYS * 5 + 1], line[160];
    for (int i = 0; i < DIRECTOR_KEYS; i++) {
        slots[5 * i] = i == g_director_slot ? '[' : ' ';
        slots[5 * i + 1] = (char)('1' + i);
        slots[5 * i + 2] = g_director_key_mask & (1u << i) ? '*' : '.';
        slots[5 * i + 3] = i == g_director_slot ? ']' : ' ';
        slots[5 * i + 4] = ' ';
    }
    slots[sizeof slots - 1] = 0;
    snprintf(line, sizeof line, "Director %us %s %s", g_director_duration,
             g_director_preview ? "PREVIEW" : "", slots);
    fb_reset();
    fb_bg((RGB){16, 20, 32});
    fb_fg((RGB){230, 219, 163});
    studio_line(g_terminal_rows - 2, 1, g_terminal_cols - 1, line);
    studio_line(g_terminal_rows - 1, 1, g_terminal_cols - 1,
                "1-8 time · hjkl camera · y theme · w weather · d light · a audio");
    studio_line(g_terminal_rows, 1, g_terminal_cols - 1,
                "Enter keyframe · x clear · +/- length · p preview · g GIF · K close");
    fb_puts("\x1b[0m");
    fwrite(fb_, 1, fblen_, stdout);
    fflush(stdout);
}

static void director_editor_key(unsigned char c) {
    if (c == 'p') {
        if (g_director_preview) director_stop_preview();
        else if (g_director_key_mask) {
            g_director_before_preview = director_capture_look();
            g_director_before_x = g_vx;
            g_director_before_y = g_vy;
            g_director_preview = true;
            g_director_started = wfc_platform_now_ms();
        }
        return;
    }
    director_stop_preview();
    uint32_t bit = UINT32_C(1) << g_director_slot;
    if (c >= '1' && c <= '8') {
        g_director_slot = c - '1';
        if (g_director_key_mask & (1u << g_director_slot))
            director_apply(g_director_keys[g_director_slot]);
    } else if (c == '\r' || c == '\n') {
        g_director_key_mask |= bit;
        g_director_keys[g_director_slot] = director_capture_look();
    } else if (c == 'x') g_director_key_mask &= ~bit;
    else if (c == '+' && g_director_duration < 20) g_director_duration++;
    else if (c == '-' && g_director_duration > 2) g_director_duration--;
    else if (c == 'h') g_vx = (g_vx + W_ - 1) % W_;
    else if (c == 'l') g_vx = (g_vx + 1) % W_;
    else if (c == 'k') g_vy = (g_vy + H_ - 1) % H_;
    else if (c == 'j') g_vy = (g_vy + 1) % H_;
    else if (c == 'y') {
        g_theme = (g_theme + 1) % 8;
        BIOMES = BIOMES_SEASONAL[g_theme >= 4 ? g_theme - 4 : 0];
    }
    else if (c == 'w') g_no_weather = !g_no_weather;
    else if (c == 'd') g_daycycle = !g_daycycle;
    else if (c == 'a') { g_sound = !g_sound; ambient_update(); }
    else if (c == 'g') set_note(director_export("director.gif") ?
                               "saved director.gif" : "GIF needs keyframes and a smaller canvas");
    full_repaint_ = true;
}

static bool g_checkpoint_input;
static char g_checkpoint_name[64];

static void studio_checkpoint_key(int key, unsigned char c) {
    size_t len = strlen(g_checkpoint_name);
    if (key == KEY_ESC || c == 3) g_checkpoint_input = false;
    else if (c == '\r' || c == '\n') {
        char path[512];
        int n = snprintf(path, sizeof path, "%s/%s.wfcp", session_display_dir(), g_checkpoint_name);
        if (!len || n < 0 || (size_t)n >= sizeof path || access(path, F_OK) == 0)
            set_note("checkpoint needs a new name");
        else {
            bool ready = !g_session_dir[0] || wfc_session_ensure_dir(g_session_dir);
            set_note(ready && world_save_file(path) ? "checkpoint saved: %s" : "checkpoint failed: %s", path);
        }
        g_checkpoint_input = false;
    } else {
        if (c == 127 || c == 8) {
            if (len) g_checkpoint_name[len - 1] = 0;
        } else if (len + 1 < sizeof g_checkpoint_name &&
                   (isalnum(c) || c == '-' || c == '_')) {
            g_checkpoint_name[len] = (char)c;
            g_checkpoint_name[len + 1] = 0;
        }
        set_note("checkpoint name: %s", g_checkpoint_name);
    }
}

#endif
