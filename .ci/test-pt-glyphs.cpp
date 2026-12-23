#include "PtFontGlyph.h"
#include <cassert>
#include <stdexcept>

int main()
{
    using namespace PtFontGlyph;
    const unsigned w = 5, h = 8;
    const Pixels base = {
        0,0,0,0,0,
        0,0,2,0,0,
        0,2,0,2,0,
        0,2,0,2,0,
        2,2,2,2,2,
        2,0,0,0,2,
        2,0,0,0,2,
        0,0,0,0,0
    };
    auto roundTrip = [](const Pixels& pixels, unsigned width, unsigned height) {
        auto compressed = encode(pixels, width, height);
        assert(decode(compressed.data(), compressed.size(), width, height) == pixels);
    };
    roundTrip(base, w, h);
    const auto tilde = withAccent(base, w, h);
    assert(tilde.size() == base.size() && tilde != base);
    assert(std::count(tilde.begin(), tilde.begin() + 2*w, 2) >= 3);
    roundTrip(tilde, w, h);
    const Pixels i = {0,0, 2,0, 0,0, 0,0, 2,0, 2,0, 2,0, 0,0};
    const auto acute = withAccent(i, 2, 8, true, true);
    assert(acute[5] == 2 && acute[6] == 2);
    roundTrip(acute, 2, 8);
    bool rejected = false;
    try { decode(nullptr, 0, 2, 8); } catch (std::runtime_error const&) { rejected = true; }
    assert(rejected);
}
