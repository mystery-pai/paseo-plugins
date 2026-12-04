import { type PluginWorkspacePanelProps, useAgent } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import React from "react";
import { ScrollView, Text, View } from "react-native";
import type { SessionSummary } from "../shared/rpc";
import { PressScale } from "./motion";
import { clearSelectedSession, selectSession } from "./selected-session";

type Colors = PluginWorkspacePanelProps["theme"]["colors"];

// The chats in a bot's shared workspace. One chip per chat, newest first; the
// panel follows the focused chat by default and lets the user peek at another.
export function SessionSwitcher({
  colors,
  workspaceId,
  sessions,
  active,
  focusedAgentId,
}: {
  colors: Colors;
  workspaceId: string;
  sessions: SessionSummary[];
  active?: string;
  focusedAgentId?: string;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ borderBottomWidth: 1, borderBottomColor: colors.border }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingVertical: 8 }}
    >
      {sessions.map((session) => (
        <SessionChip
          key={session.agentId}
          colors={colors}
          session={session}
          active={session.agentId === active}
          onPress={() => {
            if (session.agentId === active && focusedAgentId && focusedAgentId !== session.agentId) clearSelectedSession(workspaceId);
            else selectSession(workspaceId, session.agentId);
          }}
        />
      ))}
    </ScrollView>
  );
}

function SessionChip({ colors, session, active, onPress }: { colors: Colors; session: SessionSummary; active: boolean; onPress(): void }) {
  const title = useAgent(session.agentId, (agent) => agent.title);
  const label = title || session.title || session.agentId.slice(0, 8);
  return (
    <PressScale
      accessibilityRole="button"
      aria-selected={active}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        maxWidth: 220,
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: active ? colors.accent : colors.border,
        backgroundColor: active ? colors.surface2 : pressed ? colors.surface1 : colors.surface0,
      })}
    >
      <View style={{ flexShrink: 1 }}>
        <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12, lineHeight: 16, fontWeight: active ? "600" : "500" }}>
          {label}
        </Text>
      </View>
      {session.stuck > 0 ? (
        <Icon name="OctagonAlert" size={11} color={colors.statusDanger} />
      ) : session.openQuestions > 0 ? (
        <Icon name="MessageCircleQuestion" size={11} color={colors.accent} />
      ) : session.finished ? (
        <Icon name="CircleCheck" size={11} color={colors.statusSuccess} />
      ) : session.total > 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 10, lineHeight: 14, fontVariant: ["tabular-nums"] }}>
          {session.done}/{session.total}
        </Text>
      ) : null}
    </PressScale>
  );
}
