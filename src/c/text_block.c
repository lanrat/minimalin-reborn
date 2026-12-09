#include <pebble.h>
#include "text_block.h"
#include "geometry.h"
#include "dim_color.h"

// #define DEBUG 1

// Dimmed text is drawn in a color between the text and the background when the
// palette has one (white on black becomes dark gray). Often it doesn't: the
// default info color is already the darkest gray above black, and the B&W
// platforms have no grays at all. Then dim_rect knocks out every other pixel of
// the text instead, which works on any colors.
static bool dimmer_color(const GColor color, const GColor background, GColor * out){
#ifdef PBL_COLOR
  return dim_color_argb8(color.argb, background.argb, &out->argb);
#else
  return false;
#endif
}

// Knock out every other pixel of the rect in the background color, so whatever
// was drawn there reads at about half strength. The pattern is anchored to the
// screen (the layer fills it), so it doesn't shift as the block moves.
static void dim_rect(GContext * ctx, const GRect rect, const GColor background){
  graphics_context_set_stroke_color(ctx, background);
  for(int y = rect.origin.y; y < rect.origin.y + rect.size.h; y++){
    for(int x = rect.origin.x + ((rect.origin.x + y) & 1); x < rect.origin.x + rect.size.w; x += 2){
      graphics_draw_pixel(ctx, GPoint(x, y));
    }
  }
}

static void text_block_update_proc(struct Layer *layer, GContext *ctx){
  TextBlock * text_block = * (TextBlock**) layer_get_data(layer);
  text_block->updating = true;
#ifdef DEBUG
  graphics_context_set_stroke_color(ctx, GColorRed);
  graphics_draw_rect(ctx, text_block->frame);
#endif
  if(text_block->update_proc != NULL){
    text_block->update_proc(text_block);
  }
  if(text_block_get_ready(text_block) && text_block_get_enabled(text_block)){
    GRect frame = text_block->frame;
#ifdef HIGH_DPI_INFO
    // update_proc above may have added or dropped the second line, so measure
    // it now: with one present, both lines straddle the block's center.
    const int sub_height = text_block_sub_height(text_block);
    frame.origin.y += text_block->sub_above ? sub_height / 2 : -sub_height / 2;
#endif
    GColor color = text_block->color;
    const bool checkerboard = text_block->dimmed && !dimmer_color(color, text_block->dim_background, &color);
    graphics_context_set_text_color(ctx, color);
    graphics_draw_text(ctx, text_block->text, text_block->font, frame, GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
    if(checkerboard){
      dim_rect(ctx, frame, text_block->dim_background);
    }
#ifdef HIGH_DPI_INFO
    if(sub_height > 0){
      const int sub_y = text_block->sub_above
        ? frame.origin.y - sub_height + text_block->sub_pull
        : frame.origin.y + frame.size.h - text_block->sub_pull;
      const GRect sub_frame = GRect(frame.origin.x,
                                    sub_y,
                                    frame.size.w,
                                    sub_height + SUB_TEXT_SLACK);
      GColor sub_color = text_block->sub_color;
      const bool sub_checkerboard = text_block->dimmed && !dimmer_color(sub_color, text_block->dim_background, &sub_color);
      graphics_context_set_text_color(ctx, sub_color);
      graphics_draw_text(ctx, text_block->sub_text, text_block->sub_font, sub_frame, GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
      if(sub_checkerboard){
        dim_rect(ctx, sub_frame, text_block->dim_background);
      }
    }
#endif
  }
  text_block->updating = false;
}

TextBlock * text_block_create(Layer * parent_layer, const GPoint center, const GFont font){
  TextBlock * text_block = (TextBlock *) calloc(1, sizeof(TextBlock));
  Layer * layer = layer_create_with_data(layer_get_frame(parent_layer), sizeof(TextBlock*));
  TextBlock ** data = (TextBlock**) layer_get_data(layer);
  *data = text_block;
  text_block->layer = layer;
  text_block->font = font;
  text_block->enabled = true;
  text_block->ready = true;
  text_block->updating = false;
  const GSize size = TEXT_BLOCK_SIZE;
  const GRect frame = (GRect) {
    .origin = GPoint(center.x - size.w / 2 , center.y - size.h / 2),
    .size   = size
  };
  text_block->frame = frame;
  layer_set_update_proc(layer, text_block_update_proc);
  layer_add_child(parent_layer, layer);
  return text_block;
}

void text_block_set_context(TextBlock * text_block, void * context){
  text_block->context = context;
}

void * text_block_get_context(const TextBlock * const text_block){
  return text_block->context;
}

TextBlock * text_block_destroy(TextBlock * text_block){
  layer_destroy(text_block->layer);
  free(text_block);
  return NULL;
}

void text_block_set_text(TextBlock * text_block, const char * text, const GColor color){
  strncpy(text_block->text, text, sizeof(text_block->text) - 1);
  text_block->text[sizeof(text_block->text) - 1] = '\0';
  text_block->color = color;
  text_block_mark_dirty(text_block);
}

void text_block_set_dimmed(TextBlock * text_block, const bool dimmed, const GColor background){
  text_block->dimmed = dimmed;
  text_block->dim_background = background;
  text_block_mark_dirty(text_block);
}

#ifdef HIGH_DPI_INFO
void text_block_set_sub_font(TextBlock * text_block, const GFont font, const int height, const int pull, const bool above){
  text_block->sub_font = font;
  text_block->sub_height = height;
  text_block->sub_pull = pull;
  text_block->sub_above = above;
}

void text_block_set_sub_text(TextBlock * text_block, const char * text, const GColor color){
  strncpy(text_block->sub_text, text, sizeof(text_block->sub_text) - 1);
  text_block->sub_text[sizeof(text_block->sub_text) - 1] = '\0';
  text_block->sub_color = color;
  text_block_mark_dirty(text_block);
}
#endif

int text_block_sub_height(const TextBlock * const text_block){
#ifdef HIGH_DPI_INFO
  if(text_block->sub_font != NULL && strlen(text_block->sub_text) != 0){
    return text_block->sub_height;
  }
#endif
  return 0;
}

void text_block_set_visible(TextBlock * text_block, const bool visible){
  layer_set_hidden(text_block->layer, !visible);
  text_block_mark_dirty(text_block);
}

bool text_block_get_visible(const TextBlock * const text_block){
  return text_block_get_enabled(text_block) &&
   strlen(text_block->text) != 0 &&
   !layer_get_hidden(text_block->layer);
}

void text_block_set_ready(TextBlock * text_block, const bool ready){
  text_block->ready = ready;
  text_block_mark_dirty(text_block);
}

bool text_block_get_ready(const TextBlock * const text_block){
  return text_block->ready;
}

void text_block_set_enabled(TextBlock * text_block, const bool enabled){
  text_block->enabled = enabled;
  text_block_mark_dirty(text_block);
}

bool text_block_get_enabled(const TextBlock * const text_block){
  return text_block->enabled;
}

void text_block_move(TextBlock * text_block, const GPoint center){
  text_block->frame = grect_from_center_and_size(center, TEXT_BLOCK_SIZE);
  text_block_mark_dirty(text_block);
}

void text_block_mark_dirty(TextBlock * text_block){
  if(!text_block->updating){
    layer_mark_dirty(text_block->layer);
  }
}

void text_block_set_update_proc(TextBlock * text_block, TextBlockUpdateProc update_proc){
   text_block->update_proc = update_proc;
}
