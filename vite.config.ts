import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	base: "./",
	plugins: [react(), tailwindcss()],
	server: {
		host: true,
		port: 5175,
	},
	build: {
		target: "esnext",
		rollupOptions: {
			input: {
				main: resolve(import.meta.dirname, "index.html"),
				marble_maze: resolve(
					import.meta.dirname,
					"games/marble_maze/index.html",
				),
				subway_runner: resolve(
					import.meta.dirname,
					"games/subway_runner/index.html",
				),
				crane_tower: resolve(
					import.meta.dirname,
					"games/crane_tower/index.html",
				),
				artillery_siege: resolve(
					import.meta.dirname,
					"games/artillery_siege/index.html",
				),
				cyber_pong: resolve(import.meta.dirname, "games/cyber_pong/index.html"),
				wormix: resolve(import.meta.dirname, "games/wormix/index.html"),
				void_dungeon: resolve(
					import.meta.dirname,
					"games/void_dungeon/index.html",
				),
				space_battler: resolve(
					import.meta.dirname,
					"games/space_battler/frontend/index.html",
				),
				space_battler_cinematic: resolve(
					import.meta.dirname,
					"games/space_battler/frontend/cinematic.html",
				),
			},
		},
	},
});
