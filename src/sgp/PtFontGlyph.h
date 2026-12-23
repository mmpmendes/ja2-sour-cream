#pragma once

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <vector>

// Runtime-only glyph synthesis: original fonts do not contain a Portuguese
// tilde or acute on I/i. No original font bytes are modified on disk or shipped as assets.
namespace PtFontGlyph
{
using Pixels = std::vector<std::uint8_t>;

inline Pixels decode(const std::uint8_t* input, std::size_t length,
    unsigned width, unsigned height)
{
    Pixels pixels(width * height);
    std::size_t pos = 0;
    for (unsigned y = 0; y < height; ++y)
    {
        unsigned x = 0;
        while (true)
        {
            if (pos == length) throw std::runtime_error("Truncated font glyph");
            const auto code = input[pos++];
            if (!code) break;
            const auto count = static_cast<unsigned>(code & 127);
            if (!count || x + count > width) throw std::runtime_error("Invalid font glyph");
            if (!(code & 128))
            {
                if (pos + count > length) throw std::runtime_error("Truncated font glyph");
                std::copy_n(input + pos, count, pixels.begin() + y * width + x);
                pos += count;
            }
            x += count;
        }
    }
    return pixels;
}

inline Pixels withAccent(const Pixels& source, unsigned width, unsigned height, bool acute = false, bool dotted = false)
{
    if (width < (acute ? 2u : 3u) || height < 5 || source.size() != width * height)
        throw std::runtime_error("Portuguese font glyph too small");
    unsigned first = height;
    unsigned last = 0;
    std::uint8_t foreground = 0;
    for (unsigned y = 0; y < height; ++y)
    {
        for (unsigned x = 0; x < width; ++x)
        {
            if (auto c = source[y * width + x]; c)
            {
                first = std::min(first, y);
                last = std::max(last, y);
                if (c > 1) foreground = c;
            }
        }
    }
    if (first == height || !foreground) throw std::runtime_error("Blank font glyph");
    // Discard the isolated dot of a lowercase i. Leave the body and its
    // shadow intact. Fonts with a joined dot still get an acute on top.
    if (dotted)
    {
        unsigned y = first;
        while (y < last && std::any_of(source.begin() + y * width,
            source.begin() + (y + 1) * width, [](auto c) { return c > 1; })) ++y;
        if (y < last)
        {
            while (y < last && std::none_of(source.begin() + y * width,
                source.begin() + (y + 1) * width, [](auto c) { return c > 1; })) ++y;
            if (y < last && y - first <= 4) first = y;
        }
    }

    // Reserve two rows for the accent, retaining the original glyph dimensions
    // and advance. Compress only vertically for very small capital glyphs.
    const unsigned bodyStart = std::max(first, 2u);
    const unsigned bodyEnd = std::min(height - 1, std::max(last, bodyStart + last - first));
    const unsigned targetRows = bodyEnd - bodyStart + 1;
    const unsigned sourceRows = last - first + 1;
    Pixels pixels(width * height);
    for (unsigned y = 0; y < targetRows; ++y)
    {
        const unsigned src = first + (targetRows == 1 ? 0 : y * (sourceRows - 1) / (targetRows - 1));
        std::copy_n(source.begin() + src * width, width, pixels.begin() + (bodyStart + y) * width);
    }
    if (acute)
    {
        const unsigned left = (width - 2) / 2;
        pixels[(bodyStart - 2) * width + left + 1] = foreground;
        pixels[(bodyStart - 1) * width + left] = foreground;
        return pixels;
    }
    const unsigned markWidth = std::min(width, 5u);
    const unsigned left = (width - markWidth) / 2;
    const unsigned markTop = bodyStart - 2;
    for (unsigned x = 0; x < markWidth; ++x)
    {
        const unsigned dy = (x <= 1 || x + 1 == markWidth) ? (x == 0 ? 1u : 0u) : 1u;
        pixels[(markTop + dy) * width + left + x] = foreground;
    }
    return pixels;
}

inline Pixels encode(const Pixels& pixels, unsigned width, unsigned height)
{
    Pixels result;
    for (unsigned y = 0; y < height; ++y)
    {
        unsigned x = 0;
        while (x < width)
        {
            const bool clear = pixels[y * width + x] == 0;
            unsigned n = 1;
            while (x + n < width && n < 127 &&
                   (pixels[y * width + x + n] == 0) == clear) ++n;
            result.push_back(static_cast<std::uint8_t>(n | (clear ? 128 : 0)));
            if (!clear)
                result.insert(result.end(), pixels.begin() + y * width + x,
                              pixels.begin() + y * width + x + n);
            x += n;
        }
        result.push_back(0);
    }
    return result;
}
} // namespace PtFontGlyph
