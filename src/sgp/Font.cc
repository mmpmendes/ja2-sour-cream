#include <stdarg.h>
#include "HImage.h"
#include "Types.h"
#include "Font.h"
#include "Debug.h"
#include "VSurface.h"
#include "VObject.h"
#include "VObject_Blitters.h"
#include "UILayout.h"
#include "GameInstance.h"
#include "ContentManager.h"
#include "Logger.h"
#include "PtFontGlyph.h"
#include <unordered_set>
#include <algorithm>
#include <vector>

typedef UINT16 GlyphIdx;

static std::unordered_set<SGPFont> fontsWithPortugueseGlyphs;


// Destination printing parameters
SGPFont             FontDefault      = 0;
static SGPVSurface* FontDestBuffer;
static SGPRect      FontDestRegion   = { 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT };
static UINT16       FontForeground16 = 0;
static UINT16       FontBackground16 = 0;
static UINT16       FontShadow16     = DEFAULT_SHADOW;

// Temp, for saving printing parameters
static SGPFont      SaveFontDefault      = 0;
static SGPVSurface* SaveFontDestBuffer   = NULL;
static SGPRect      SaveFontDestRegion   = { 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT };
static UINT16       SaveFontForeground16 = 0;
static UINT16       SaveFontShadow16     = 0;
static UINT16       SaveFontBackground16 = 0;

/* Sets both the foreground and the background colors of the current font. The
 * top byte of the parameter word is the background color, and the bottom byte
 * is the foreground. */
void SetFontColors(UINT16 usColors)
{
	UINT8 ubForeground = usColors & 0xFF;
	UINT8 ubBackground = (usColors >> 8) & 0xFF;

	SetFontForeground(ubForeground);
	SetFontBackground(ubBackground);
}


/* Sets the foreground color of the currently selected font. The parameter is
 * the index into the 8-bit palette. In 16BPP mode, the RGB values from the
 * palette are used to create the pixel color. Note that if you change fonts,
 * the selected foreground/background colors will stay at what they are
 * currently set to. */
void SetFontForeground(UINT8 ubForeground)
{
	if (!FontDefault) return;
	const SGPPaletteEntry* const c = &FontDefault->Palette()[ubForeground];
	FontForeground16 = Get16BPPColor(FROMRGB(c->r, c->g, c->b));
}


void SetFontShadow(UINT8 ubShadow)
{
	if (!FontDefault) return;
	const SGPPaletteEntry* const c = &FontDefault->Palette()[ubShadow];
	FontShadow16 = Get16BPPColor(FROMRGB(c->r, c->g, c->b));

	if (ubShadow != 0 && FontShadow16 == 0) FontShadow16 = 1;
}


/* Sets the Background color of the currently selected font. The parameter is
 * the index into the 8-bit palette. In 16BPP mode, the RGB values from the
 * palette are used to create the pixel color. If the background value is zero,
 * the background of the font will be transparent.  Note that if you change
 * fonts, the selected foreground/background colors will stay at what they are
 * currently set to. */
void SetFontBackground(UINT8 ubBackground)
{
	if (!FontDefault) return;
	const SGPPaletteEntry* const c = &FontDefault->Palette()[ubBackground];
	FontBackground16 = Get16BPPColor(FROMRGB(c->r, c->g, c->b));
}


// Appending the glyphs (rather than replacing existing glyphs) preserves
// the source fonts and existing mappings for all non-Portuguese languages.
static void AppendPortugueseGlyphs(SGPImage& image)
{
    auto const originalCount = image.usNumberOfObjects;
    const std::uint8_t* const originalData = image.pImageData;
    const ETRLEObject* const originalObjects = image.pETRLEObject;
    std::vector<std::uint8_t> data(originalData, originalData + image.uiSizePixData);
    std::vector<ETRLEObject> objects(originalObjects, originalObjects + originalCount);
    for (unsigned index : {0u, 14u, 26u, 40u, 8u, 34u}) // A, O, a, o, I, i
    {
        if (index >= originalCount) throw std::runtime_error("Missing Latin base font glyph");
        auto object = originalObjects[index];
        if (object.uiDataOffset > image.uiSizePixData ||
            object.uiDataLength > image.uiSizePixData - object.uiDataOffset)
            throw std::runtime_error("Invalid source font glyph offset");
        auto pixels = PtFontGlyph::decode(originalData + object.uiDataOffset,
            object.uiDataLength, object.usWidth, object.usHeight);
        auto glyph = PtFontGlyph::encode(PtFontGlyph::withAccent(pixels, object.usWidth,
            object.usHeight, index == 8 || index == 34, index == 34), object.usWidth, object.usHeight);
        object.uiDataOffset = data.size();
        object.uiDataLength = glyph.size();
        data.insert(data.end(), glyph.begin(), glyph.end());
        objects.push_back(object);
    }
    image.pETRLEObject.Allocate(objects.size());
    std::copy(objects.begin(), objects.end(), static_cast<ETRLEObject*>(image.pETRLEObject));
    image.pImageData.Allocate(data.size());
    std::copy(data.begin(), data.end(), static_cast<UINT8*>(image.pImageData));
    image.usNumberOfObjects = objects.size();
    image.uiSizePixData = data.size();
}

/* Loads a font from an ETRLE file */
SGPFont LoadFontFile(const char *filename)
{
	AutoSGPImage image(CreateImage(filename, IMAGE_ALLIMAGEDATA));
	bool portuguese = GCM && GCM->getUiLanguage() == UiLanguage::PortuguesePortugal;
	if (portuguese)
	{
		try { AppendPortugueseGlyphs(*image); }
		catch (std::runtime_error const& error)
		{
			// A nonstandard mod font may not have all Latin base glyphs.
			SLOGW("Cannot add Portuguese glyphs to {}: {}", filename, error.what());
			portuguese = false;
		}
	}
	SGPFont const font = AddVideoObjectFromHImage(image.get());
	fontsWithPortugueseGlyphs.erase(font);
	if (portuguese) fontsWithPortugueseGlyphs.insert(font);
	if (!FontDefault) FontDefault = font;
	return font;
}


/* Returns the width of a given character in the font. */
static UINT32 GetWidth(SGPFont const hSrcVObject, GlyphIdx const ssIndex)
{
	// Get Offsets from Index into structure
	ETRLEObject const& pTrav = hSrcVObject->SubregionProperties(ssIndex);
	return pTrav.usWidth + pTrav.sOffsetX;
}


/* Returns the length of a string in pixels, depending on the font given. */
INT16 StringPixLength(const ST::utf32_buffer& codepoints, SGPFont font)
{
	UINT32 w = 0;
	for (char32_t c : codepoints)
	{
		w += GetCharWidth(font, c);
	}
	return w;
}


/* Saves the current font printing settings into temporary locations. */
void SaveFontSettings(void)
{
	SaveFontDefault      = FontDefault;
	SaveFontDestBuffer   = FontDestBuffer;
	SaveFontDestRegion   = FontDestRegion;
	SaveFontForeground16 = FontForeground16;
	SaveFontShadow16     = FontShadow16;
	SaveFontBackground16 = FontBackground16;
}


/* Restores the last saved font printing settings from the temporary lactions */
void RestoreFontSettings(void)
{
	FontDefault      = SaveFontDefault;
	FontDestBuffer   = SaveFontDestBuffer;
	FontDestRegion   = SaveFontDestRegion;
	FontForeground16 = SaveFontForeground16;
	FontShadow16     = SaveFontShadow16;
	FontBackground16 = SaveFontBackground16;
}


/* Returns the height of a given character in the font. */
static UINT32 GetHeight(SGPFont hSrcVObject, INT16 ssIndex)
{
	// Get Offsets from Index into structure
	ETRLEObject const& pTrav = hSrcVObject->SubregionProperties(ssIndex);
	return pTrav.usHeight + pTrav.sOffsetY;
}


/* Returns the height of the first character in a font. */
UINT16 GetFontHeight(SGPFont const font)
{
	return GetHeight(font, 0);
}


bool IsPrintableChar(char32_t c)
{
	auto translationTable = GCM->getTranslationTable();
	auto result = translationTable->find(c);
	return result != translationTable->end();
}


/* Given a unicode codepoint, this function returns the index of the glyph. If no glyph
 * exists for the requested codepoint, the glyph index of '?' is returned. */
static GlyphIdx GetGlyphIndex(SGPFont font, char32_t c)
{
	auto translationTable = GCM->getTranslationTable();
	auto result = translationTable->find(c);
	if (result != translationTable->end()) {
		auto const index = result->second;
		if (index >= PT_EXTRA_GLYPH && index < PT_EXTRA_GLYPH + PT_EXTRA_GLYPH_COUNT)
		{
			if (fontsWithPortugueseGlyphs.count(font) && font->SubregionCount() >= PT_EXTRA_GLYPH_COUNT)
				return font->SubregionCount() - PT_EXTRA_GLYPH_COUNT + index - PT_EXTRA_GLYPH;
			// Non-standard font: preserve the Latin base and never index past its glyphs.
			constexpr GlyphIdx latinBase[] = {0, 14, 26, 40, 8, 34};
			auto const base = latinBase[index - PT_EXTRA_GLYPH];
			if (base < font->SubregionCount()) return base;
			auto const question = translationTable->find(U'?')->second;
			return question < font->SubregionCount() ? question : 0;
		}
		return index;
	}
	SLOGE("Invalid character given U+{04x}", c);
	auto questionMark = translationTable->find(L'?')->second;
	return questionMark;
}


UINT32 GetCharWidth(SGPFont SGPFont, char32_t c)
{
	return GetWidth(SGPFont, GetGlyphIndex(SGPFont, c));
}


/* Sets the current font number. */
void SetFont(SGPFont const font)
{
	Assert(font);
	FontDefault = font;
}


void SetFontAttributes(SGPFont const font, UINT8 const foreground, UINT8 const shadow, UINT8 const background)
{
	SetFont(font);
	SetFontForeground(foreground);
	SetFontShadow(shadow);
	SetFontBackground(background);
}


void SetFontDestBuffer(SGPVSurface* const dst, const INT32 x1, const INT32 y1, const INT32 x2, const INT32 y2)
{
	Assert(x2 > x1);
	Assert(y2 > y1);

	FontDestBuffer         = dst;
	FontDestRegion.iLeft   = x1;
	FontDestRegion.iTop    = y1;
	FontDestRegion.iRight  = x2;
	FontDestRegion.iBottom = y2;
}


void SetFontDestBuffer(SGPVSurface* const dst)
{
	SetFontDestBuffer(dst, 0, 0, dst->Width(), dst->Height());
}


void FindFontRightCoordinates(INT16 sLeft, INT16 sTop, INT16 sWidth, INT16 sHeight, const ST::utf32_buffer& codepoints, SGPFont font, INT16* psNewX, INT16* psNewY)
{
	// Compute the coordinates to center the text
	auto const pt{ HRightVCenterAlign{ sWidth, sHeight }(sLeft, sTop, codepoints, font) };
	*psNewX = static_cast<INT16>(pt.x);
	*psNewY = static_cast<INT16>(pt.y);
}


void FindFontCenterCoordinates(INT16 sLeft, INT16 sTop, INT16 sWidth, INT16 sHeight, const ST::utf32_buffer& codepoints, SGPFont font, INT16* psNewX, INT16* psNewY)
{
	// Compute the coordinates to center the text
	auto const pt{ HCenterVCenterAlign{ sWidth, sHeight }(sLeft, sTop, codepoints, font) };
	*psNewX = static_cast<INT16>(pt.x);
	*psNewY = static_cast<INT16>(pt.y);
}


void GPrint(INT32 x, INT32 y, const ST::utf32_buffer& codepoints)
{
	SGPVSurface::Lock l(FontDestBuffer);
	UINT16* const buf   = l.Buffer<UINT16>();
	UINT32  const pitch = l.Pitch();
	SGPFont const font  = FontDefault;
	for (char32_t c : codepoints)
	{
		GlyphIdx const glyph = GetGlyphIndex(font, c);
		Blt8BPPDataTo16BPPBufferTransparentClip(buf, pitch, font, x, y, glyph, &FontDestRegion);
		x += GetWidth(font, glyph);
	}
}


UINT32 MPrintChar(INT32 x, INT32 y, char32_t c)
{
	SGPFont  const font  = FontDefault;
	GlyphIdx const glyph = GetGlyphIndex(font, c);
	{ SGPVSurface::Lock l(FontDestBuffer);
		Blt8BPPDataTo16BPPBufferMonoShadowClip(l.Buffer<UINT16>(), l.Pitch(), font, x, y, glyph, &FontDestRegion, FontForeground16, FontBackground16, FontShadow16);
	}
	return GetWidth(font, glyph);
}


void MPrintBuffer(UINT16* pDestBuf, UINT32 uiDestPitchBYTES, INT32 x, INT32 y, const ST::utf32_buffer& codepoints)
{
	SGPFont const font = FontDefault;
	for (char32_t c : codepoints)
	{
		GlyphIdx const glyph = GetGlyphIndex(font, c);
		Blt8BPPDataTo16BPPBufferMonoShadowClip(pDestBuf, uiDestPitchBYTES, font, x, y, glyph, &FontDestRegion, FontForeground16, FontBackground16, FontShadow16);
		x += GetWidth(font, glyph);
	}
}


void MPrint(INT32 x, INT32 y, const ST::utf32_buffer& codepoints)
{
	SGPVSurface::Lock l(FontDestBuffer);
	MPrintBuffer(l.Buffer<UINT16>(), l.Pitch(), x, y, codepoints);
}


void MPrint(int const x, int const y, ST::string const& text, IAlignment const& alignment)
{
	auto const codepoints{ text.to_utf32() };
	auto const alignedPosition{ alignment(x, y, codepoints, FontDefault) };
	MPrint(alignedPosition.x, alignedPosition.y, codepoints);
}


void MPrint(int x, int y, int64_t value, IAlignment const& alignment)
{
	MPrint(x, y, ST::string::from_int(value), alignment);
}


SDL_Point CenterAlign::operator()(int x, int y,
	ST::utf32_buffer const& codepoints, SGPFont const font) const
{
	return { (width - StringPixLength(codepoints, font) + 1) / 2 + x, y };
}


SDL_Point RightAlign::operator()(int x, int y,
	ST::utf32_buffer const& codepoints, SGPFont const font) const
{
	return { width - StringPixLength(codepoints, font) + x, y };
}


SDL_Point HCenterVCenterAlign::operator()(int x, int y,
	ST::utf32_buffer const& codepoints, SGPFont const font) const
{
	return { (width - StringPixLength(codepoints, font) + 1) / 2 + x,
		(height - GetFontHeight(font)) / 2 + y };
}


SDL_Point HRightVCenterAlign::operator()(int x, int y,
	ST::utf32_buffer const& codepoints, SGPFont const font) const
{
	return { width - StringPixLength(codepoints, font) + x,
		(height - GetFontHeight(font)) / 2 + y };
}
