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
				main: resolve(__dirname, "index.html"),
				marble_maze: resolve(__dirname, "games/marble_maze/index.html"),
				subway_runner: resolve(__dirname, "games/subway_runner/index.html"),
				crane_tower: resolve(__dirname, "games/crane_tower/index.html"),
				artillery_siege: resolve(__dirname, "games/artillery_siege/index.html"),
				cyber_pong: resolve(__dirname, "games/cyber_pong/index.html"),
				wormix: resolve(__dirname, "games/wormix/index.html"),
				void_dungeon: resolve(__dirname, "games/void_dungeon/index.html"),
				space_battler: resolve(
					__dirname,
					"games/space_battler/frontend/index.html",
				),
			},
		},
	},
});
