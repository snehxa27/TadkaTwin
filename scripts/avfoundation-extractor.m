#import <Foundation/Foundation.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreMedia/CoreMedia.h>
#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <math.h>
#include <stdint.h>

static uint64_t computeAHash64(CGImageRef image) {
  uint8_t pixels[64];
  memset(pixels, 0, sizeof(pixels));
  CGColorSpaceRef cs = CGColorSpaceCreateDeviceGray();
  CGContextRef ctx = CGBitmapContextCreate(pixels, 8, 8, 8, 8, cs, (CGBitmapInfo)kCGImageAlphaNone);
  CGColorSpaceRelease(cs);
  if (!ctx) return 0;
  CGContextSetInterpolationQuality(ctx, kCGInterpolationLow);
  CGContextDrawImage(ctx, CGRectMake(0, 0, 8, 8), image);
  CGContextRelease(ctx);

  uint32_t sum = 0;
  for (int i = 0; i < 64; i++) sum += pixels[i];
  double avg = (double)sum / 64.0;

  uint64_t hash = 0;
  for (int i = 0; i < 64; i++) {
    if ((double)pixels[i] >= avg) hash |= (1ULL << i);
  }
  return hash;
}

static int hamming64(uint64_t a, uint64_t b) {
  return __builtin_popcountll(a ^ b);
}

static CGImageRef resizeImageIfNeeded(CGImageRef src, int maxEdge) {
  size_t w = CGImageGetWidth(src);
  size_t h = CGImageGetHeight(src);
  size_t longest = w >= h ? w : h;
  if (maxEdge <= 0 || (int)longest <= maxEdge) {
    CGImageRetain(src);
    return src;
  }
  double scale = (double)maxEdge / (double)longest;
  size_t targetW = (size_t)llround((double)w * scale);
  size_t targetH = (size_t)llround((double)h * scale);
  if (targetW < 1) targetW = 1;
  if (targetH < 1) targetH = 1;

  CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
  CGContextRef ctx = CGBitmapContextCreate(NULL, targetW, targetH, 8, 0, cs, kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
  CGColorSpaceRelease(cs);
  if (!ctx) {
    CGImageRetain(src);
    return src;
  }
  CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);
  CGContextDrawImage(ctx, CGRectMake(0, 0, targetW, targetH), src);
  CGImageRef out = CGBitmapContextCreateImage(ctx);
  CGContextRelease(ctx);
  if (!out) {
    CGImageRetain(src);
    return src;
  }
  return out;
}

static long writeJpeg(CGImageRef img, NSString *path, double quality) {
  NSURL *outUrl = [NSURL fileURLWithPath:path];
  CGImageDestinationRef dest = CGImageDestinationCreateWithURL((__bridge CFURLRef)outUrl, (__bridge CFStringRef)UTTypeJPEG.identifier, 1, NULL);
  if (!dest) return -1;
  NSDictionary *opts = @{ (__bridge NSString *)kCGImageDestinationLossyCompressionQuality: @(quality) };
  CGImageDestinationAddImage(dest, img, (__bridge CFDictionaryRef)opts);
  BOOL ok = CGImageDestinationFinalize(dest);
  CFRelease(dest);
  if (!ok) return -1;
  NSDictionary *attrs = [[NSFileManager defaultManager] attributesOfItemAtPath:path error:nil];
  return [attrs fileSize];
}

static void printJsonError(NSString *code, NSString *message) {
  NSDictionary *err = @{ @"ok": @NO, @"errorCode": code, @"errorMessage": message };
  NSData *data = [NSJSONSerialization dataWithJSONObject:err options:0 error:nil];
  if (data) {
    fwrite(data.bytes, 1, data.length, stdout);
    fwrite("\n", 1, 1, stdout);
  }
}

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc < 8) {
      printJsonError(@"INVALID_ARGS", @"Usage: avf-extractor <video> <outDir> <intervalSec> <maxFrames> <dedupeThreshold> <frameMaxWidth> <thumbMaxWidth>");
      return 1;
    }
    NSString *videoPath = [NSString stringWithUTF8String:argv[1]];
    NSString *outDir = [NSString stringWithUTF8String:argv[2]];
    double intervalSec = fmax(0.5, atof(argv[3]));
    int maxFrames = atoi(argv[4]);
    if (maxFrames < 1) maxFrames = 1;
    if (maxFrames > 60) maxFrames = 60;
    int dedupeThreshold = atoi(argv[5]);
    if (dedupeThreshold < 0) dedupeThreshold = 0;
    int frameMaxWidth = atoi(argv[6]);
    int thumbMaxWidth = atoi(argv[7]);

    NSFileManager *fm = [NSFileManager defaultManager];
    if (![fm fileExistsAtPath:videoPath]) {
      printJsonError(@"VIDEO_NOT_FOUND", @"Video file does not exist on disk");
      return 2;
    }
    [fm createDirectoryAtPath:outDir withIntermediateDirectories:YES attributes:nil error:nil];

    NSURL *url = [NSURL fileURLWithPath:videoPath];
    AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:@{ AVURLAssetPreferPreciseDurationAndTimingKey: @YES }];

    #pragma clang diagnostic push
    #pragma clang diagnostic ignored "-Wdeprecated-declarations"
    NSArray<AVAssetTrack *> *tracks = [asset tracksWithMediaType:AVMediaTypeVideo];
    #pragma clang diagnostic pop
    double durationSec = CMTimeGetSeconds(asset.duration);

    if (tracks.count == 0 || isnan(durationSec) || isinf(durationSec) || durationSec <= 0.0) {
      printJsonError(@"CORRUPTED_VIDEO", @"File has no readable video track or valid duration");
      return 3;
    }

    AVAssetTrack *track = tracks[0];
    CGSize rawSize = CGSizeApplyAffineTransform(track.naturalSize, track.preferredTransform);
    int videoW = (int)llround(fabs(rawSize.width));
    int videoH = (int)llround(fabs(rawSize.height));
    double fps = track.nominalFrameRate;

    AVAssetImageGenerator *gen = [AVAssetImageGenerator assetImageGeneratorWithAsset:asset];
    gen.appliesPreferredTrackTransform = YES;
    gen.requestedTimeToleranceBefore = kCMTimeZero;
    gen.requestedTimeToleranceAfter = kCMTimeZero;

    NSMutableArray *framesOut = [NSMutableArray array];
    int sampledCount = 0;
    int duplicateFramesSkipped = 0;
    BOOL hasPrevHash = NO;
    uint64_t prevHash = 0;

    // Sample evenly at intervalSec up to durationSec (clamping last sample slightly before EOF)
    double maxTs = fmax(0.0, durationSec - 0.05);
    for (double t = 0.0; t <= maxTs + 0.001 && (int)framesOut.count < maxFrames; t += intervalSec) {
      double reqSec = fmin(t, maxTs);
      CMTime reqTime = CMTimeMakeWithSeconds(reqSec, 600);
      CMTime actualTime = kCMTimeZero;
      NSError *err = nil;
      #pragma clang diagnostic push
      #pragma clang diagnostic ignored "-Wdeprecated-declarations"
      CGImageRef cgImg = [gen copyCGImageAtTime:reqTime actualTime:&actualTime error:&err];
      #pragma clang diagnostic pop
      if (!cgImg) continue;

      sampledCount++;
      uint64_t h64 = computeAHash64(cgImg);
      if (hasPrevHash && dedupeThreshold > 0 && hamming64(prevHash, h64) <= dedupeThreshold) {
        duplicateFramesSkipped++;
        CGImageRelease(cgImg);
        continue;
      }

      prevHash = h64;
      hasPrevHash = YES;

      double actualSec = CMTimeGetSeconds(actualTime);
      if (isnan(actualSec) || actualSec < 0) actualSec = reqSec;
      long tsMs = (long)llround(actualSec * 1000.0);
      int idx = (int)framesOut.count + 1;

      NSString *frameFile = [NSString stringWithFormat:@"frame_%03d_%ld.jpg", idx, tsMs];
      NSString *thumbFile = [NSString stringWithFormat:@"thumb_%03d_%ld.jpg", idx, tsMs];

      CGImageRef fullResized = resizeImageIfNeeded(cgImg, frameMaxWidth);
      CGImageRef thumbResized = resizeImageIfNeeded(cgImg, thumbMaxWidth);
      long frameBytes = writeJpeg(fullResized, [outDir stringByAppendingPathComponent:frameFile], 0.84);
      long thumbBytes = writeJpeg(thumbResized, [outDir stringByAppendingPathComponent:thumbFile], 0.78);

      int fw = (int)CGImageGetWidth(fullResized);
      int fh = (int)CGImageGetHeight(fullResized);
      CGImageRelease(fullResized);
      CGImageRelease(thumbResized);
      CGImageRelease(cgImg);

      if (frameBytes <= 0 || thumbBytes <= 0) continue;

      [framesOut addObject:@{
        @"index": @(idx),
        @"requestedTimestampSec": @(round(reqSec * 1000.0) / 1000.0),
        @"timestampSec": @(round(actualSec * 1000.0) / 1000.0),
        @"timestampMs": @(tsMs),
        @"width": @(fw),
        @"height": @(fh),
        @"frameFile": frameFile,
        @"thumbFile": thumbFile,
        @"frameBytes": @(frameBytes),
        @"thumbBytes": @(thumbBytes),
        @"perceptualHash": [NSString stringWithFormat:@"%016llx", h64]
      }];
    }

    if (framesOut.count == 0) {
      printJsonError(@"CORRUPTED_VIDEO", @"Unable to decode any video frames from file");
      return 4;
    }

    NSDictionary *result = @{
      @"ok": @YES,
      @"engine": @"macos_avfoundation",
      @"durationSec": @(round(durationSec * 1000.0) / 1000.0),
      @"width": @(videoW),
      @"height": @(videoH),
      @"fps": @(round(fps * 100.0) / 100.0),
      @"sampledCount": @(sampledCount),
      @"extractedCount": @(framesOut.count),
      @"duplicateFramesSkipped": @(duplicateFramesSkipped),
      @"frames": framesOut
    };
    NSData *json = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
    fwrite(json.bytes, 1, json.length, stdout);
    fwrite("\n", 1, 1, stdout);
  }
  return 0;
}
