import { Config } from "@remotion/cli/config";

Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(95);
Config.setCodec("h264");
Config.setCrf(16);
Config.setPixelFormat("yuv420p");
Config.setOverwriteOutput(true);
Config.setEntryPoint("src/index.ts");
// Offthread frame extraction cache; raise if long 4K timelines stutter in the studio.
Config.setOffthreadVideoCacheSizeInBytes(2 * 1024 * 1024 * 1024);
