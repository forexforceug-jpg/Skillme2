import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { booking_id, provider_token } = await req.json();
    if (!booking_id || !provider_token) {
      throw new Error("booking_id and provider_token are required");
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const authHeader = req.headers.get("Authorization");
    const jwt = authHeader?.replace("Bearer ", "");
    if (!jwt) throw new Error("Missing authorization");

    const { data: { user }, error: authError } = await supabase.auth.getUser(jwt);
    if (authError || !user) throw new Error("Unauthorized");

    const { data: booking, error: bookingError } = await supabase
      .from("bookings")
      .select("*, lessons(title)")
      .eq("id", booking_id)
      .eq("teacher_id", user.id)
      .single();
    if (bookingError || !booking) throw new Error("Booking not found");
    if (booking.google_meet_link) {
      return new Response(JSON.stringify({ meet_link: booking.google_meet_link }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const start = new Date(booking.scheduled_at);
    const end = new Date(start.getTime() + (booking.duration_minutes || 60) * 60_000);

    const eventResponse = await fetch(
      "https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${provider_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          summary: `Skillme2: ${booking.lesson_title_snapshot || booking.lessons?.title || "Live lesson"}`,
          description: booking.focus
            ? `Student focus: ${booking.focus}`
            : "Live lesson booked on Skillme2.",
          start: { dateTime: start.toISOString() },
          end: { dateTime: end.toISOString() },
          attendees: [],
          conferenceData: {
            createRequest: {
              requestId: `skillme2-${booking.id}-${start.toISOString()}`,
              conferenceSolutionKey: { type: "hangoutsMeet" },
            },
          },
        }),
      },
    );

    if (!eventResponse.ok) {
      const details = await eventResponse.text();
      throw new Error(`Google Calendar returned ${eventResponse.status}: ${details}`);
    }

    const event = await eventResponse.json();
    const meetLink = event.hangoutLink
      || event.conferenceData?.entryPoints?.find((entry: any) => entry.entryPointType === "video")?.uri;
    if (!meetLink) throw new Error("Google Calendar did not return a Meet link");

    const { error: updateError } = await supabase
      .from("bookings")
      .update({
        google_meet_link: meetLink,
        google_calendar_event_id: event.id,
      })
      .eq("id", booking.id);
    if (updateError) throw updateError;

    return new Response(JSON.stringify({ meet_link: meetLink, event_id: event.id }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
