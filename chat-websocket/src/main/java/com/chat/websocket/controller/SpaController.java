package com.chat.websocket.controller;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** Lets a page refresh on an Angular route load the app instead of a 404. */
@Controller
public class SpaController {
    @GetMapping({"/choose", "/video", "/room/{id}"})
    public String forward() {
        return "forward:/index.html";
    }
}
