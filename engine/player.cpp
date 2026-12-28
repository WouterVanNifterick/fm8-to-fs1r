// FM8 to FS1R, by Wouter van Nifterick
// The FS1R for the page's workers: FSVR's engine, for whole notes at once and for playing live.
#include <cstdint>
#include <memory>
#include <vector>
#include "fsvr.h"

namespace {
std::unique_ptr<fsvr::Device> device;
std::vector<uint8_t> input;
std::vector<float> left, right;
struct { float operators[4][2][8], parts[4]; } heard;
}

extern "C" {

// Where the caller writes a performance's SysEx.
__attribute__((export_name("input_at"))) uint8_t* input_at(int bytes) {
    input.resize(static_cast<size_t>(bytes));
    return input.data();
}

// A fresh machine with that performance in its edit buffer.
__attribute__((export_name("load"))) void load(double rate, int effects) {
    device = std::make_unique<fsvr::Device>();
    device->setSampleRate(rate);
    device->setFxBypass(effects == 0);
    // As one state, not as messages: a sequence that comes as a message of its own has the performance play it as the
    // sequence's header says, where this performance has settings of its own.
    device->setState(input.data(), input.size());
}

__attribute__((export_name("midi"))) void midi(int a, int b, int c) {
    const uint8_t bytes[3] = {static_cast<uint8_t>(a), static_cast<uint8_t>(b), static_cast<uint8_t>(c)};
    const int kind = a & 0xF0;
    device->sendMidi(bytes, kind == 0xC0 || kind == 0xD0 ? 2 : 3);
}

// The bytes at `input_at` as one message, for a change of a parameter.
__attribute__((export_name("sysex"))) void sysex() { device->sendMidi(input.data(), input.size()); }

// The level of every operator in dB, by part, voiced and unvoiced, since the last time.
__attribute__((export_name("levels_at"))) float* levels_at() {
    device->levels(heard.operators, heard.parts);
    return &heard.operators[0][0][0];
}

// Plays on; the samples are at `left_at` and `right_at` until the next call.
__attribute__((export_name("play"))) void play(int samples) {
    left.resize(static_cast<size_t>(samples));
    right.resize(static_cast<size_t>(samples));
    for (int at = 0; at < samples; at += 64) device->process(&left[at], &right[at], samples - at < 64 ? samples - at : 64);
}
__attribute__((export_name("left_at"))) float* left_at() { return left.data(); }
__attribute__((export_name("right_at"))) float* right_at() { return right.data(); }

}
